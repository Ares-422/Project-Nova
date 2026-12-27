// src/systems/debug/poseTab.js
// Debug panel: the pose editor tab.

import { slugifyPoseName } from '../../utils/poses.js';

/** Methods of DebugSystem; `this` is the DebugSystem instance. */
export const poseTabMethods = {
  _addPoseTab() {
    const section = this._createSection('Poses');
    section.open = true;

    const state = { poses: [], errors: [], selectedId: null, loadedName: '', dirty: false };
    let sliderControls = [];

    const smallHeading = (text) => {
      const el = document.createElement('div');
      el.textContent = text;
      el.classList.add('dbg-heading');
      return el;
    };

    // ---- Status + list -------------------------------------------------
    const topRow = document.createElement('div');
    topRow.classList.add('dbg-row');
    const status = document.createElement('div');
    status.setAttribute('role', 'status');
    status.classList.add('dbg-status');
    const reloadButton = this._createButton('Reload', () => refresh(), 'quiet small');
    reloadButton.classList.add('dbg-fixed');
    topRow.append(status, reloadButton);
    section.appendChild(topRow);

    const grid = document.createElement('div');
    grid.classList.add('dbg-grid', 'dbg-scroll');
    const poseFilter = document.createElement('input');
    poseFilter.type = 'search';
    poseFilter.placeholder = 'Filter poses …';
    poseFilter.setAttribute('aria-label', 'Filter poses');
    poseFilter.addEventListener('input', () => renderList());
    section.append(poseFilter, grid);

    const setStatus = (text, kind = 'info') => {
      status.textContent = text;
      status.dataset.kind = kind;
    };

    // ---- Editor ---------------------------------------------------------
    section.appendChild(smallHeading('Edit pose'));

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.maxLength = 60;
    nameInput.placeholder = 'Pose name';
    nameInput.setAttribute('aria-label', 'Pose name');

    const descInput = document.createElement('input');
    descInput.type = 'text';
    descInput.maxLength = 300;
    descInput.placeholder = 'Description (optional)';
    descInput.setAttribute('aria-label', 'Pose description');

    const fileHint = document.createElement('div');
    fileHint.classList.add('dbg-file');
    section.append(nameInput, descInput, fileHint);

    const buttonRow = document.createElement('div');
    buttonRow.classList.add('dbg-row');
    const saveButton = this._createButton('Save', () => save(), 'primary');
    const newButton = this._createButton('New', () => newPose());
    const deleteButton = this._createButton('Delete', () => remove(), 'danger');
    buttonRow.append(saveButton, newButton, deleteButton);
    section.appendChild(buttonRow);

    const editHint = document.createElement('div');
    editHint.textContent =
      'Adjust the sliders, enter a name, save. Changing the name creates a new pose (the old one stays). "Abs" = absolute angles instead of an offset to the animation (for poses close to the body).';
    editHint.classList.add('dbg-hint');
    section.appendChild(editHint);

    const captureButton = this._createButton('Capture current frame', () => captureCurrentFrame());
    section.appendChild(captureButton);

    // ---- Sliders ---------------------------------------------------------
    const onEdit = () => {
      this.motionBlocks.setPoseActive(true);
      markDirty();
    };
    const opts = { absoluteToggle: true, onEdit };
    const groups = [
      this._addBoneRotationControls(
        section,
        'Head Rotations',
        [
          ['neck', 'Neck'],
          ['head', 'Head'],
        ],
        opts,
      ),
      this._addBoneRotationControls(
        section,
        'Upper Body Rotations',
        [
          ['chest', 'Chest'],
          ['upperChest', 'Upper Chest'],
        ],
        opts,
      ),
      this._addBoneRotationControls(
        section,
        'Arm Rotations',
        [
          ['leftShoulder', 'Left Shoulder'],
          ['rightShoulder', 'Right Shoulder'],
          ['leftUpperArm', 'Left Upper Arm'],
          ['leftLowerArm', 'Left Lower Arm'],
          ['rightUpperArm', 'Right Upper Arm'],
          ['rightLowerArm', 'Right Lower Arm'],
        ],
        opts,
      ),
      this._addBoneRotationControls(
        section,
        'Hand Rotations',
        [
          ['leftHand', 'Left Hand'],
          ['rightHand', 'Right Hand'],
        ],
        opts,
      ),
      this._addBoneRotationControls(
        section,
        'Finger Rotations',
        [
          ['leftThumbMetacarpal', 'Left Thumb Metacarpal'],
          ['leftThumbProximal', 'Left Thumb Proximal'],
          ['leftThumbIntermediate', 'Left Thumb Intermediate'],
          ['leftThumbDistal', 'Left Thumb Distal'],
          ['leftIndexProximal', 'Left Index Proximal'],
          ['leftIndexIntermediate', 'Left Index Intermediate'],
          ['leftIndexDistal', 'Left Index Distal'],
          ['leftMiddleProximal', 'Left Middle Proximal'],
          ['leftMiddleIntermediate', 'Left Middle Intermediate'],
          ['leftMiddleDistal', 'Left Middle Distal'],
          ['leftRingProximal', 'Left Ring Proximal'],
          ['leftRingIntermediate', 'Left Ring Intermediate'],
          ['leftRingDistal', 'Left Ring Distal'],
          ['leftLittleProximal', 'Left Little Proximal'],
          ['leftLittleIntermediate', 'Left Little Intermediate'],
          ['leftLittleDistal', 'Left Little Distal'],
          ['rightThumbMetacarpal', 'Right Thumb Metacarpal'],
          ['rightThumbProximal', 'Right Thumb Proximal'],
          ['rightThumbIntermediate', 'Right Thumb Intermediate'],
          ['rightThumbDistal', 'Right Thumb Distal'],
          ['rightIndexProximal', 'Right Index Proximal'],
          ['rightIndexIntermediate', 'Right Index Intermediate'],
          ['rightIndexDistal', 'Right Index Distal'],
          ['rightMiddleProximal', 'Right Middle Proximal'],
          ['rightMiddleIntermediate', 'Right Middle Intermediate'],
          ['rightMiddleDistal', 'Right Middle Distal'],
          ['rightRingProximal', 'Right Ring Proximal'],
          ['rightRingIntermediate', 'Right Ring Intermediate'],
          ['rightRingDistal', 'Right Ring Distal'],
          ['rightLittleProximal', 'Right Little Proximal'],
          ['rightLittleIntermediate', 'Right Little Intermediate'],
          ['rightLittleDistal', 'Right Little Distal'],
        ],
        opts,
      ),
      this._addBoneRotationControls(
        section,
        'Lower Body Rotations',
        [
          ['hips', 'Hips / Pelvis'],
          ['spine', 'Spine'],
        ],
        opts,
      ),
      this._addBoneRotationControls(
        section,
        'Leg Rotations',
        [
          ['leftUpperLeg', 'Left Upper Leg'],
          ['leftLowerLeg', 'Left Lower Leg'],
          ['leftFoot', 'Left Foot'],
          ['leftToes', 'Left Toes'],
          ['rightUpperLeg', 'Right Upper Leg'],
          ['rightLowerLeg', 'Right Lower Leg'],
          ['rightFoot', 'Right Foot'],
          ['rightToes', 'Right Toes'],
        ],
        opts,
      ),
    ];
    sliderControls = groups.flat();

    const resetButton = this._createButton('Reset pose', () => {
      this.motionBlocks.resetPose();
      syncSliders();
      markDirty();
    });
    section.appendChild(resetButton);

    // ---- Logic ----------------------------------------------------------
    const syncSliders = () => {
      for (const control of sliderControls) {
        const degrees = this.motionBlocks.getBoneRotation(control.boneName, control.axis);
        control.slider.value = String(degrees);
        control.value.textContent = `${degrees}°`;
        if (control.absInput) {
          const isAbs = this.motionBlocks.isBoneAbsolute(control.boneName);
          control.absInput.checked = isAbs;
          control.card.classList.toggle('is-absolute', isAbs);
        }
      }
    };

    const renderList = () => {
      grid.replaceChildren();
      const needle = poseFilter.value.trim().toLowerCase();
      for (const { id, pose } of state.poses.filter((p) => p.pose.name.toLowerCase().includes(needle))) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pose-btn';
        const selected = id === state.selectedId;
        btn.classList.toggle('active', selected);
        btn.textContent = selected && state.dirty ? `${pose.name} •` : pose.name;
        btn.title = `${pose.name}${pose.description ? ` – ${pose.description}` : ''} (${id}.json)`;
        btn.dataset.cmd = pose.name;
        btn.dataset.cmdGroup = 'Pose';
        btn.addEventListener('click', () => select(id));
        grid.appendChild(btn);
      }
      deleteButton.disabled = !state.selectedId;
      fileHint.textContent = state.selectedId
        ? `File: server_animation/poses/${state.selectedId}.json`
        : `New file: server_animation/poses/${slugifyPoseName(nameInput.value) || '…'}.json`;
    };

    const markDirty = () => {
      state.dirty = true;
      renderList();
    };

    const captureCurrentFrame = () => {
      const snapshot = this.motionBlocks.captureAnimatedPose();
      this.motionBlocks.applyPose(snapshot, { immediate: true });
      if (!nameInput.value.trim()) nameInput.value = 'Animation snapshot';
      if (!descInput.value.trim()) descInput.value = 'Captured from the current avatar animation frame.';
      syncSliders();
      markDirty();
      setStatus('Frame captured. Adjust if needed, then save the pose.', 'ok');
    };

    const select = (id) => {
      const entry = state.poses.find((p) => p.id === id);
      if (!entry) return;
      this.motionBlocks.applyPose(entry.pose, { immediate: true });
      state.selectedId = id;
      state.loadedName = entry.pose.name;
      state.dirty = false;
      nameInput.value = entry.pose.name;
      descInput.value = entry.pose.description ?? '';
      syncSliders();
      renderList();
    };

    const newPose = () => {
      this.motionBlocks.resetPose();
      state.selectedId = null;
      state.loadedName = '';
      state.dirty = false;
      nameInput.value = '';
      descInput.value = '';
      syncSliders();
      renderList();
      nameInput.focus();
    };

    const refresh = async () => {
      setStatus('Loading poses …');
      try {
        const { poses, errors } = await this.poseClient.list();
        poses.sort((a, b) => a.pose.name.localeCompare(b.pose.name, 'de'));
        state.poses = poses;
        state.errors = errors;
        if (state.selectedId && !poses.some((p) => p.id === state.selectedId)) state.selectedId = null;
        renderList();
        const problem = errors.length
          ? ` · ${errors.length} invalid file(s): ${errors.map((e) => e.file).join(', ')}`
          : '';
        setStatus(`${poses.length} poses loaded${problem}`, errors.length ? 'error' : 'info');
      } catch (err) {
        state.poses = [];
        renderList();
        setStatus(err?.message ?? String(err), 'error');
      }
    };

    const save = async () => {
      const name = nameInput.value.trim();
      if (!name) {
        setStatus('Please enter a name.', 'error');
        nameInput.focus();
        return;
      }
      const id = state.selectedId && name === state.loadedName ? state.selectedId : slugifyPoseName(name);
      if (!id) {
        setStatus('The name contains no usable characters (A–Z, 0–9).', 'error');
        return;
      }
      const existing = state.poses.find((p) => p.id === id);
      if (
        existing &&
        id !== state.selectedId &&
        !window.confirm(`Overwrite pose "${existing.pose.name}" (${id}.json)?`)
      ) {
        return;
      }

      const pose = { ...this.motionBlocks.getPoseSnapshot(), name, description: descInput.value.trim() };
      try {
        await this.poseClient.save(id, pose);
        state.selectedId = id;
        state.loadedName = name;
        state.dirty = false;
        await refresh();
        setStatus(`"${name}" saved (${id}.json)`, 'ok');
      } catch (err) {
        setStatus(`Saving failed: ${err?.message ?? err}`, 'error');
      }
    };

    const remove = async () => {
      const id = state.selectedId;
      if (!id) return;
      const entry = state.poses.find((p) => p.id === id);
      if (!window.confirm(`Permanently delete pose "${entry?.pose.name ?? id}" (${id}.json)?`)) return;
      try {
        await this.poseClient.remove(id);
        state.selectedId = null;
        state.loadedName = '';
        state.dirty = false;
        await refresh();
        setStatus(`"${entry?.pose.name ?? id}" deleted`, 'ok');
      } catch (err) {
        setStatus(`Deleting failed: ${err?.message ?? err}`, 'error');
      }
    };

    nameInput.addEventListener('input', renderList);
    nameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') save();
    });

    this._poseUI = { syncSliders, markDirty, refresh };
    this.panel.appendChild(section);
    renderList();
    refresh();
  },
};
