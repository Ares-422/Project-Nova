export class PrimitiveRegionHider {
    _geometries = new Map();
    hide(sourceId, geometry, triangles) {
        let state = this._geometries.get(geometry);
        if (!state) {
            const index = geometry.getIndex();
            if (!index) return false;
            state = {
                index,
                original: new Map(),
                sources: new Map()
            };
            this._geometries.set(geometry, state);
        }
        const wanted = state.sources.get(sourceId) ?? new Set();
        const triangleCount = Math.floor(state.index.count / 3);
        for (const triangle of triangles){
            if (triangle < 0 || triangle >= triangleCount) continue;
            wanted.add(triangle);
            if (!state.original.has(triangle)) {
                const at = triangle * 3;
                state.original.set(triangle, [
                    state.index.getX(at),
                    state.index.getX(at + 1),
                    state.index.getX(at + 2)
                ]);
            }
        }
        state.sources.set(sourceId, wanted);
        write(state);
        return true;
    }
    release(sourceId) {
        for (const [geometry, state] of this._geometries){
            if (!state.sources.delete(sourceId)) continue;
            write(state);
            if (state.sources.size === 0) this._geometries.delete(geometry);
        }
    }
    withRegionsShown(read) {
        for (const state of this._geometries.values())write(state, new Set());
        try {
            return read();
        } finally{
            for (const state of this._geometries.values())write(state);
        }
    }
    restoreAll() {
        for (const state of this._geometries.values()){
            state.sources.clear();
            write(state);
        }
        this._geometries.clear();
    }
}
function write(state, hidden = hiddenBySources(state)) {
    for (const [triangle, [a, b, c]] of state.original){
        const at = triangle * 3;
        if (hidden.has(triangle)) {
            state.index.setX(at, a);
            state.index.setX(at + 1, a);
            state.index.setX(at + 2, a);
        } else {
            state.index.setX(at, a);
            state.index.setX(at + 1, b);
            state.index.setX(at + 2, c);
        }
    }
    state.index.needsUpdate = true;
}
function hiddenBySources(state) {
    const hidden = new Set();
    for (const triangles of state.sources.values()){
        for (const triangle of triangles)hidden.add(triangle);
    }
    return hidden;
}


//# sourceURL=primitiveRegionHiding.ts