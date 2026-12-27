import * as THREE from "three";
import { isRecord } from "./records.js";
const VRM_EXTENSION_PATTERN = /^(VRM|VRMC_)/;
const DEFAULT_PRIMITIVE_MODE = 4;
function toRecord(value) {
    return isRecord(value) ? value : null;
}
function toStringOrNull(value) {
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
function toNumberOrNull(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function toStringArray(value) {
    if (!Array.isArray(value)) return [];
    return value.filter((item)=>typeof item === "string");
}
function toVec3(value) {
    if (!Array.isArray(value) || value.length < 3) return null;
    const x = toNumberOrNull(value[0]);
    const y = toNumberOrNull(value[1]);
    const z = toNumberOrNull(value[2]);
    return x === null || y === null || z === null ? null : [
        x,
        y,
        z
    ];
}
function toVec4(value) {
    if (!Array.isArray(value) || value.length < 4) return null;
    const x = toNumberOrNull(value[0]);
    const y = toNumberOrNull(value[1]);
    const z = toNumberOrNull(value[2]);
    const w = toNumberOrNull(value[3]);
    return x === null || y === null || z === null || w === null ? null : [
        x,
        y,
        z,
        w
    ];
}
function dedupeStrings(values) {
    return Array.from(new Set(values.filter((value)=>value.length > 0)));
}
function formatTextureSize(value) {
    if (!value) return null;
    return `${value[0]}x${value[1]}`;
}
function buildParentIndexMap(rawNodes) {
    const parentIndexMap = new Map();
    rawNodes.forEach((_node, index)=>{
        parentIndexMap.set(index, null);
    });
    rawNodes.forEach((node, parentIndex)=>{
        const children = Array.isArray(node.children) ? node.children : [];
        children.forEach((childIndex)=>{
            if (typeof childIndex === "number") {
                parentIndexMap.set(childIndex, parentIndex);
            }
        });
    });
    return parentIndexMap;
}
function buildPrimitiveBindingKey(nodeIndex, meshIndex, primitiveIndex, fallbackKey = null) {
    if (nodeIndex !== null) {
        return `${nodeIndex}:${meshIndex}:${primitiveIndex}`;
    }
    if (fallbackKey) {
        return `${fallbackKey}:${meshIndex}:${primitiveIndex}`;
    }
    return `mesh:${meshIndex}:${primitiveIndex}`;
}
function sanitizeRuntimeMetaValue(value) {
    if (value instanceof THREE.Texture || value instanceof THREE.Object3D || value instanceof HTMLImageElement) {
        return null;
    }
    if (Array.isArray(value)) {
        return value.map((item)=>sanitizeRuntimeMetaValue(item));
    }
    if (isRecord(value)) {
        const next = {};
        Object.entries(value).forEach(([key, item])=>{
            next[key] = sanitizeRuntimeMetaValue(item);
        });
        return next;
    }
    return value;
}
function resolveRuntimeMetadata(avatar) {
    const meta = avatar?.vrm?.meta;
    if (!meta || !isRecord(meta)) return null;
    const next = {};
    Object.entries(meta).forEach(([key, value])=>{
        next[key] = sanitizeRuntimeMetaValue(value);
    });
    return next;
}
function resolveAssetSummary(rawJson, avatar) {
    const extensions = toRecord(rawJson.extensions);
    const vrm1 = toRecord(extensions?.VRMC_vrm);
    const vrm0 = toRecord(extensions?.VRM);
    const runtimeMetaVersion = avatar?.vrm?.meta?.metaVersion;
    let specVersion = "unknown";
    let vrmExtensionName = null;
    if (vrm1) {
        specVersion = "1";
        vrmExtensionName = "VRMC_vrm";
    } else if (vrm0) {
        specVersion = "0";
        vrmExtensionName = "VRM";
    } else if (runtimeMetaVersion === "1") {
        specVersion = "1";
    } else if (runtimeMetaVersion === "0") {
        specVersion = "0";
    }
    const asset = toRecord(rawJson.asset);
    return {
        generator: toStringOrNull(asset?.generator),
        version: toStringOrNull(asset?.version),
        minVersion: toStringOrNull(asset?.minVersion),
        extensionsUsed: dedupeStrings(toStringArray(rawJson.extensionsUsed)),
        extensionsRequired: dedupeStrings(toStringArray(rawJson.extensionsRequired)),
        topLevelExtensionKeys: dedupeStrings(Object.keys(extensions ?? {})),
        vrmExtensionName,
        specVersion
    };
}
function resolveMetadata(rawJson, avatar) {
    const extensions = toRecord(rawJson.extensions);
    const vrm1 = toRecord(extensions?.VRMC_vrm);
    const vrm0 = toRecord(extensions?.VRM);
    const rawMetadata = toRecord(vrm1?.meta) ?? toRecord(vrm0?.meta);
    if (rawMetadata) return rawMetadata;
    return resolveRuntimeMetadata(avatar);
}
function resolveBoneEntries(rawJson, avatar) {
    const extensions = toRecord(rawJson.extensions);
    const vrm1 = toRecord(extensions?.VRMC_vrm);
    const vrm0 = toRecord(extensions?.VRM);
    const entries = [];
    const vrm1Humanoid = toRecord(vrm1?.humanoid);
    const vrm1HumanBones = toRecord(vrm1Humanoid?.humanBones);
    Object.entries(vrm1HumanBones ?? {}).forEach(([humanBoneName, value])=>{
        const nodeIndex = toNumberOrNull(toRecord(value)?.node);
        entries.push({
            humanBoneName,
            nodeIndex
        });
    });
    const vrm0Humanoid = toRecord(vrm0?.humanoid);
    const vrm0HumanBones = Array.isArray(vrm0Humanoid?.humanBones) ? vrm0Humanoid.humanBones : [];
    vrm0HumanBones.forEach((value)=>{
        const entry = toRecord(value);
        const humanBoneName = toStringOrNull(entry?.bone);
        if (!humanBoneName) return;
        entries.push({
            humanBoneName,
            nodeIndex: toNumberOrNull(entry?.node)
        });
    });
    if (entries.length > 0) {
        return entries;
    }
    const runtimeHumanBones = avatar?.vrm?.humanoid?.humanBones;
    if (!runtimeHumanBones || !isRecord(runtimeHumanBones)) {
        return entries;
    }
    return Object.keys(runtimeHumanBones).map((humanBoneName)=>({
            humanBoneName,
            nodeIndex: null
        }));
}
function resolveNodeIndexForObject(avatar, object) {
    if (!avatar?.sourceGltf || !object) return null;
    let current = object;
    while(current){
        const mapping = avatar.sourceGltf.parser.associations.get(current);
        if (typeof mapping?.nodes === "number") {
            return mapping.nodes;
        }
        current = current.parent;
    }
    return null;
}
function resolveRuntimeBoneDetails(avatar, humanBoneName) {
    const humanoid = avatar?.vrm?.humanoid;
    if (!humanoid) {
        return {
            rawNodeName: null,
            normalizedNodeName: null,
            nodeIndex: null
        };
    }
    const rawNode = humanoid.getRawBoneNode(humanBoneName);
    const normalizedNode = humanoid.getNormalizedBoneNode(humanBoneName);
    const nodeIndex = resolveNodeIndexForObject(avatar, rawNode);
    return {
        rawNodeName: rawNode?.name ?? null,
        normalizedNodeName: normalizedNode?.name ?? null,
        nodeIndex
    };
}
function resolveMaterialTextureSlotsFromRaw(rawMaterial, textureNameByIndex) {
    if (!rawMaterial) return [];
    const slots = [];
    const standardSlots = [
        {
            slot: "baseColorTexture",
            index: toNumberOrNull(rawMaterial.pbrMetallicRoughness?.baseColorTexture?.index)
        },
        {
            slot: "metallicRoughnessTexture",
            index: toNumberOrNull(rawMaterial.pbrMetallicRoughness?.metallicRoughnessTexture?.index)
        },
        {
            slot: "normalTexture",
            index: toNumberOrNull(rawMaterial.normalTexture?.index)
        },
        {
            slot: "occlusionTexture",
            index: toNumberOrNull(rawMaterial.occlusionTexture?.index)
        },
        {
            slot: "emissiveTexture",
            index: toNumberOrNull(rawMaterial.emissiveTexture?.index)
        }
    ];
    standardSlots.forEach(({ slot, index })=>{
        if (index === null) return;
        slots.push({
            slot,
            textureIndex: index,
            textureName: textureNameByIndex.get(index) ?? null,
            source: "standard"
        });
    });
    const rawExtensions = toRecord(rawMaterial.extensions);
    const mtoon = toRecord(rawExtensions?.VRMC_materials_mtoon);
    Object.entries(mtoon ?? {}).forEach(([slot, value])=>{
        const textureIndex = toNumberOrNull(toRecord(value)?.index);
        if (textureIndex === null) return;
        slots.push({
            slot,
            textureIndex,
            textureName: textureNameByIndex.get(textureIndex) ?? null,
            source: "mtoon"
        });
    });
    return slots;
}
function resolveVrm0MaterialTextureSlots(rawJson, materialIndex, textureNameByIndex) {
    const extensions = toRecord(rawJson.extensions);
    const vrm0 = toRecord(extensions?.VRM);
    const materialProperties = Array.isArray(vrm0?.materialProperties) ? vrm0.materialProperties : [];
    const property = toRecord(materialProperties[materialIndex]);
    const textureProperties = toRecord(property?.textureProperties);
    const slots = [];
    Object.entries(textureProperties ?? {}).forEach(([slot, value])=>{
        const textureIndex = toNumberOrNull(value);
        if (textureIndex === null) return;
        slots.push({
            slot,
            textureIndex,
            textureName: textureNameByIndex.get(textureIndex) ?? null,
            source: "vrm0"
        });
    });
    return slots;
}
function createTextureBaseList(rawJson, document, texturePreviewUrlByIndex) {
    const rawTextures = Array.isArray(rawJson.textures) ? rawJson.textures : [];
    const rawImages = Array.isArray(rawJson.images) ? rawJson.images : [];
    const documentTextures = document?.getRoot().listTextures() ?? [];
    return rawTextures.map((rawTexture, index)=>{
        const imageIndex = toNumberOrNull(rawTexture.source);
        const rawImage = imageIndex !== null ? rawImages[imageIndex] : undefined;
        const documentTexture = documentTextures[index];
        const size = documentTexture?.getSize();
        return {
            index,
            name: toStringOrNull(documentTexture?.getName()) ?? toStringOrNull(toRecord(rawImage)?.name) ?? null,
            uri: toStringOrNull(documentTexture?.getURI()) ?? toStringOrNull(toRecord(rawImage)?.uri) ?? null,
            mimeType: toStringOrNull(documentTexture?.getMimeType()) ?? toStringOrNull(toRecord(rawImage)?.mimeType) ?? null,
            sizeLabel: formatTextureSize(size && size.length >= 2 ? [
                size[0],
                size[1]
            ] : null),
            pixelWidth: size?.[0] ?? null,
            pixelHeight: size?.[1] ?? null,
            previewUrl: texturePreviewUrlByIndex.get(index) ?? null,
            usageCount: 0,
            usedBy: []
        };
    });
}
function createMaterialList(rawJson, document, textureNameByIndex, primitiveUsages) {
    const rawMaterials = Array.isArray(rawJson.materials) ? rawJson.materials : [];
    const documentMaterials = document?.getRoot().listMaterials() ?? [];
    return rawMaterials.map((rawMaterial, index)=>{
        const documentMaterial = documentMaterials[index];
        const textureSlots = dedupeMaterialTextureSlots([
            ...resolveMaterialTextureSlotsFromRaw(rawMaterial, textureNameByIndex),
            ...resolveVrm0MaterialTextureSlots(rawJson, index, textureNameByIndex)
        ]);
        return {
            index,
            name: toStringOrNull(documentMaterial?.getName()) ?? toStringOrNull(rawMaterial.name) ?? null,
            alphaMode: toStringOrNull(documentMaterial?.getAlphaMode()) ?? toStringOrNull(rawMaterial.alphaMode) ?? "OPAQUE",
            doubleSided: typeof documentMaterial?.getDoubleSided() === "boolean" ? documentMaterial.getDoubleSided() : rawMaterial.doubleSided === true,
            extensionNames: dedupeStrings(Object.keys(toRecord(rawMaterial.extensions) ?? {})),
            usageCount: primitiveUsages.filter((usage)=>usage.materialIndex === index).length,
            textureSlots
        };
    });
}
function dedupeMaterialTextureSlots(values) {
    const seen = new Set();
    return values.filter((value)=>{
        const key = `${value.source}:${value.slot}:${value.textureIndex}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
function createPrimitiveLookup(rawJson, document) {
    const rawMeshes = Array.isArray(rawJson.meshes) ? rawJson.meshes : [];
    const documentMeshes = document?.getRoot().listMeshes() ?? [];
    const primitiveLookup = new Map();
    rawMeshes.forEach((rawMesh, meshIndex)=>{
        const documentMesh = documentMeshes[meshIndex];
        const documentPrimitives = documentMesh?.listPrimitives() ?? [];
        const rawPrimitives = Array.isArray(rawMesh.primitives) ? rawMesh.primitives : [];
        rawPrimitives.forEach((rawPrimitive, primitiveIndex)=>{
            const documentPrimitive = documentPrimitives[primitiveIndex];
            const positionAccessor = documentPrimitive?.getAttribute("POSITION");
            const vertexCount = positionAccessor?.getCount() ?? null;
            const indexAccessor = documentPrimitive?.getIndices();
            const indexCount = indexAccessor?.getCount() ?? vertexCount;
            const attributeNames = documentPrimitive ? documentPrimitive.listSemantics() : dedupeStrings(Object.keys(rawPrimitive.attributes ?? {}));
            primitiveLookup.set(`${meshIndex}:${primitiveIndex}`, {
                materialIndex: toNumberOrNull(rawPrimitive.material),
                materialName: null,
                vertexCount,
                indexCount,
                attributeNames,
                mode: documentPrimitive?.getMode() ?? rawPrimitive.mode ?? DEFAULT_PRIMITIVE_MODE,
                meshName: toStringOrNull(documentMesh?.getName()) ?? toStringOrNull(rawMesh.name) ?? null
            });
        });
    });
    return primitiveLookup;
}
function createSkinList(rawJson, document, rawNodes) {
    const rawSkins = Array.isArray(rawJson.skins) ? rawJson.skins : [];
    const documentSkins = document?.getRoot().listSkins() ?? [];
    return rawSkins.map((rawSkin, index)=>{
        const documentSkin = documentSkins[index];
        const jointNodeIndices = Array.isArray(rawSkin.joints) ? rawSkin.joints.filter((jointIndex)=>typeof jointIndex === "number") : [];
        return {
            index,
            name: toStringOrNull(documentSkin?.getName()) ?? null,
            skeletonNodeIndex: toNumberOrNull(rawSkin.skeleton),
            skeletonNodeName: toStringOrNull(rawNodes[toNumberOrNull(rawSkin.skeleton) ?? -1]?.name) ?? null,
            jointCount: jointNodeIndices.length,
            jointNodeIndices,
            jointNames: jointNodeIndices.map((jointIndex)=>toStringOrNull(rawNodes[jointIndex]?.name) ?? `node_${jointIndex}`)
        };
    });
}
function createBoneList(rawJson, avatar, rawNodes) {
    const entries = resolveBoneEntries(rawJson, avatar);
    const seen = new Set();
    return entries.filter((entry)=>{
        if (seen.has(entry.humanBoneName)) return false;
        seen.add(entry.humanBoneName);
        return true;
    }).map((entry)=>{
        const runtimeDetails = resolveRuntimeBoneDetails(avatar, entry.humanBoneName);
        const nodeIndex = entry.nodeIndex ?? runtimeDetails.nodeIndex;
        const nodeName = toStringOrNull(rawNodes[nodeIndex ?? -1]?.name) ?? runtimeDetails.rawNodeName ?? null;
        return {
            humanBoneName: entry.humanBoneName,
            nodeIndex,
            nodeName,
            rawNodeName: runtimeDetails.rawNodeName ?? nodeName,
            normalizedNodeName: runtimeDetails.normalizedNodeName
        };
    }).sort((a, b)=>a.humanBoneName.localeCompare(b.humanBoneName));
}
function createNodeList(_rawJson, rawNodes, bones) {
    const parentIndexMap = buildParentIndexMap(rawNodes);
    const boneNodeIndexSet = new Set(bones.map((bone)=>bone.nodeIndex).filter((value)=>typeof value === "number"));
    return rawNodes.map((rawNode, index)=>{
        const meshIndex = toNumberOrNull(rawNode.mesh);
        const skinIndex = toNumberOrNull(rawNode.skin);
        const kind = meshIndex !== null && skinIndex !== null ? "skinned-mesh" : meshIndex !== null ? "mesh" : boneNodeIndexSet.has(index) ? "bone" : "node";
        return {
            index,
            name: toStringOrNull(rawNode.name) ?? null,
            kind,
            parentIndex: parentIndexMap.get(index) ?? null,
            childIndices: Array.isArray(rawNode.children) ? rawNode.children.filter((childIndex)=>typeof childIndex === "number") : [],
            meshIndex,
            skinIndex,
            translation: toVec3(rawNode.translation),
            rotation: toVec4(rawNode.rotation),
            scale: toVec3(rawNode.scale)
        };
    });
}
function createMeshList(rawJson, primitiveUsages) {
    const rawMeshes = Array.isArray(rawJson.meshes) ? rawJson.meshes : [];
    return rawMeshes.map((rawMesh, index)=>({
            index,
            name: toStringOrNull(rawMesh.name) ?? null,
            primitiveCount: Array.isArray(rawMesh.primitives) ? rawMesh.primitives.length : 0,
            nodeIndices: primitiveUsages.filter((usage)=>usage.meshIndex === index).map((usage)=>usage.nodeIndex).filter((nodeIndex)=>typeof nodeIndex === "number")
        }));
}
function createPrimitiveUsageList(rawJson, rawNodes, skins, primitiveLookup, primitiveBindings) {
    const rawMeshes = Array.isArray(rawJson.meshes) ? rawJson.meshes : [];
    const bindingByKey = new Map(primitiveBindings.map((binding)=>[
            binding.bindingKey,
            binding
        ]));
    const usages = [];
    rawMeshes.forEach((rawMesh, meshIndex)=>{
        const primitiveCount = Array.isArray(rawMesh.primitives) ? rawMesh.primitives.length : 0;
        const matchingNodes = rawNodes.map((rawNode, nodeIndex)=>({
                rawNode,
                nodeIndex
            })).filter(({ rawNode })=>toNumberOrNull(rawNode.mesh) === meshIndex);
        const usageSeeds = matchingNodes.length > 0 ? matchingNodes.map(({ nodeIndex, rawNode })=>({
                nodeIndex,
                nodeName: toStringOrNull(rawNode.name) ?? null,
                skinIndex: toNumberOrNull(rawNode.skin)
            })) : [
            {
                nodeIndex: null,
                nodeName: null,
                skinIndex: null
            }
        ];
        usageSeeds.forEach(({ nodeIndex, nodeName, skinIndex })=>{
            for(let primitiveIndex = 0; primitiveIndex < primitiveCount; primitiveIndex += 1){
                const primitiveInfo = primitiveLookup.get(`${meshIndex}:${primitiveIndex}`);
                if (!primitiveInfo) continue;
                const bindingKey = buildPrimitiveBindingKey(nodeIndex, meshIndex, primitiveIndex);
                const binding = bindingByKey.get(bindingKey) ?? null;
                const skinName = skinIndex !== null ? skins[skinIndex]?.name ?? null : null;
                usages.push({
                    bindingKey,
                    nodeIndex,
                    nodeName,
                    meshIndex,
                    meshName: primitiveInfo.meshName,
                    primitiveIndex,
                    materialIndex: primitiveInfo.materialIndex,
                    materialName: primitiveInfo.materialName,
                    vertexCount: primitiveInfo.vertexCount,
                    indexCount: primitiveInfo.indexCount,
                    attributeNames: primitiveInfo.attributeNames,
                    mode: primitiveInfo.mode,
                    skinIndex,
                    skinName,
                    isRuntimeBound: Boolean(binding),
                    isRuntimeVisible: binding?.visible ?? null,
                    runtimeObjectName: binding?.objectName ?? null,
                    runtimeObjectType: binding?.objectType ?? null
                });
            }
        });
    });
    return usages.sort((a, b)=>{
        if (a.nodeIndex !== b.nodeIndex) {
            if (a.nodeIndex === null) return 1;
            if (b.nodeIndex === null) return -1;
            return a.nodeIndex - b.nodeIndex;
        }
        if (a.meshIndex !== b.meshIndex) return a.meshIndex - b.meshIndex;
        return a.primitiveIndex - b.primitiveIndex;
    });
}
function populateMaterialNames(primitiveUsages, materials) {
    const materialNameByIndex = new Map(materials.map((material)=>[
            material.index,
            material.name
        ]));
    primitiveUsages.forEach((usage)=>{
        if (usage.materialIndex === null) return;
        usage.materialName = materialNameByIndex.get(usage.materialIndex) ?? null;
    });
}
function populateTextureUsages(textures, materials) {
    const textureByIndex = new Map(textures.map((texture)=>[
            texture.index,
            texture
        ]));
    materials.forEach((material)=>{
        material.textureSlots.forEach((slot)=>{
            const texture = textureByIndex.get(slot.textureIndex);
            if (!texture) return;
            texture.usedBy.push({
                materialIndex: material.index,
                materialName: material.name,
                slot: slot.slot,
                source: slot.source
            });
            texture.usageCount += 1;
        });
    });
}
function computeTotals(args) {
    const primitiveDefinitionKeys = new Set(args.primitiveUsages.map((usage)=>`${usage.meshIndex}:${usage.primitiveIndex}`));
    const vertexCount = Array.from(primitiveDefinitionKeys).reduce((sum, key)=>{
        const usage = args.primitiveUsages.find((candidate)=>`${candidate.meshIndex}:${candidate.primitiveIndex}` === key);
        return sum + (usage?.vertexCount ?? 0);
    }, 0);
    const indexCount = Array.from(primitiveDefinitionKeys).reduce((sum, key)=>{
        const usage = args.primitiveUsages.find((candidate)=>`${candidate.meshIndex}:${candidate.primitiveIndex}` === key);
        return sum + (usage?.indexCount ?? 0);
    }, 0);
    return {
        nodeCount: args.nodes.length,
        meshCount: args.meshes.length,
        primitiveCount: primitiveDefinitionKeys.size,
        primitiveUsageCount: args.primitiveUsages.length,
        vertexCount,
        indexCount,
        skinCount: args.skins.length,
        boneCount: args.bones.length,
        materialCount: args.materials.length,
        textureCount: args.textures.length,
        runtimeBoundPrimitiveUsageCount: args.primitiveUsages.filter((usage)=>usage.isRuntimeBound).length,
        activeOverrideCount: args.activeOverrideCount
    };
}
function dedupeWarnings(values) {
    return Array.from(new Set(values.filter((value)=>value.trim().length > 0)));
}
export function sanitizeJsonDocument(jsonDocument) {
    const sanitizedJson = JSON.parse(JSON.stringify(jsonDocument.json));
    sanitizedJson.extensionsUsed = toStringArray(sanitizedJson.extensionsUsed).filter((extensionName)=>!VRM_EXTENSION_PATTERN.test(extensionName));
    sanitizedJson.extensionsRequired = toStringArray(sanitizedJson.extensionsRequired).filter((extensionName)=>!VRM_EXTENSION_PATTERN.test(extensionName));
    return {
        json: sanitizedJson,
        resources: jsonDocument.resources
    };
}
export function buildRuntimePrimitiveBindings(avatar) {
    if (!avatar.scene || !avatar.sourceGltf) {
        return {
            entries: [],
            warnings: [
                "Live avatar scene bindings are unavailable."
            ]
        };
    }
    const { associations } = avatar.sourceGltf.parser;
    const entries = [];
    avatar.scene.traverse((object)=>{
        if (!(object instanceof THREE.Mesh)) return;
        const meshMapping = associations.get(object);
        const meshIndex = toNumberOrNull(meshMapping?.meshes);
        const primitiveIndex = toNumberOrNull(isRecord(meshMapping) ? meshMapping.primitives : null);
        if (meshIndex === null || primitiveIndex === null) return;
        const nodeIndex = resolveNodeIndexForObject(avatar, object);
        const rawPrimitive = avatar.sourceGltf?.parser.json.meshes?.[meshIndex]?.primitives?.[primitiveIndex];
        const material = Array.isArray(object.material) ? object.material[0] ?? null : object.material;
        const materialMapping = material ? associations.get(material) : null;
        const materialIndex = toNumberOrNull(materialMapping?.materials) ?? toNumberOrNull(rawPrimitive?.material);
        entries.push({
            bindingKey: buildPrimitiveBindingKey(nodeIndex, meshIndex, primitiveIndex, `runtime:${object.uuid}`),
            nodeIndex,
            meshIndex,
            primitiveIndex,
            materialIndex,
            materialName: material?.name?.trim() ? material.name.trim() : null,
            objectName: object.name?.trim() ? object.name.trim() : null,
            objectType: object.type,
            visible: object.visible,
            originalVisible: object.visible,
            isSkinnedMesh: object instanceof THREE.SkinnedMesh,
            object
        });
    });
    return {
        entries: entries.sort((a, b)=>{
            if (a.nodeIndex !== b.nodeIndex) {
                if (a.nodeIndex === null) return 1;
                if (b.nodeIndex === null) return -1;
                return a.nodeIndex - b.nodeIndex;
            }
            if (a.meshIndex !== b.meshIndex) return a.meshIndex - b.meshIndex;
            return a.primitiveIndex - b.primitiveIndex;
        }),
        warnings: []
    };
}
export function buildInspectionSnapshot(args) {
    const rawNodes = Array.isArray(args.rawJson.nodes) ? args.rawJson.nodes : [];
    const primitiveBindings = args.primitiveBindings ?? [];
    const bones = createBoneList(args.rawJson, args.avatar, rawNodes);
    const primitiveLookup = createPrimitiveLookup(args.rawJson, args.document);
    const skins = createSkinList(args.rawJson, args.document, rawNodes);
    const primitiveUsages = createPrimitiveUsageList(args.rawJson, rawNodes, skins, primitiveLookup, primitiveBindings);
    const textures = createTextureBaseList(args.rawJson, args.document, args.texturePreviewUrlByIndex ?? new Map());
    const textureNameByIndex = new Map(textures.map((texture)=>[
            texture.index,
            texture.name
        ]));
    const materials = createMaterialList(args.rawJson, args.document, textureNameByIndex, primitiveUsages);
    populateMaterialNames(primitiveUsages, materials);
    populateTextureUsages(textures, materials);
    const meshes = createMeshList(args.rawJson, primitiveUsages);
    const nodes = createNodeList(args.rawJson, rawNodes, bones);
    return {
        sourceMode: args.sourceMode,
        source: args.source,
        asset: resolveAssetSummary(args.rawJson, args.avatar),
        metadata: resolveMetadata(args.rawJson, args.avatar),
        warnings: dedupeWarnings(args.warnings ?? []),
        totals: computeTotals({
            nodes,
            meshes,
            primitiveUsages,
            skins,
            bones,
            materials,
            textures,
            activeOverrideCount: args.activeOverrideCount ?? 0
        }),
        nodes,
        meshes,
        primitiveUsages,
        skins,
        bones,
        materials,
        textures
    };
}
export function createEmptyVRMEditorSessionSnapshot() {
    return {
        status: "idle",
        error: null,
        warnings: [],
        inspection: null,
        vfx: null,
        rawJson: null,
        primitiveBindings: [],
        activeOverrideCount: 0,
        canEdit: false
    };
}
export function readRawJsonFromAvatar(avatar) {
    const json = avatar?.sourceGltf?.parser?.json;
    return isRecord(json) ? json : null;
}
export function toErrorMessage(error) {
    if (error instanceof Error) return error.message;
    return String(error);
}


//# sourceURL=vrmEditorInspection.ts