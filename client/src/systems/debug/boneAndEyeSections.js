// src/systems/debug/boneAndEyeSections.js
// Debug panel: bone rotation, eyelid and iris sliders.

/** Methods of DebugSystem; `this` is the DebugSystem instance. */
export const boneAndEyeSectionsMethods = {
  _addBoneRotationControls(section, headingText, bones, { absoluteToggle = false, onEdit = null } = {}) {
    const group = document.createElement('details');
    group.className = 'dbg-group';
    const summary = document.createElement('summary');
    summary.textContent = headingText.replace(/ Rotations$/, '');
    group.appendChild(summary);

    const grid = document.createElement('div');
    grid.classList.add('dbg-stack');
    const controls = [];

    for (const [boneName, label] of bones) {
      const card = document.createElement('div');
      card.classList.add('dbg-bone');

      const title = document.createElement('div');
      title.textContent = label;
      title.classList.add('dbg-bone-title');

      const hasBone = Boolean(this.vrm.getBoneNode(boneName));
      let absInput = null;
      const cardControls = [];
      if (absoluteToggle) {
        const header = document.createElement('div');
        header.classList.add('dbg-bone-head');
        const absLabel = document.createElement('label');
        absLabel.title = 'Absolute angles instead of an offset to the animation';
        absLabel.classList.add('dbg-check');
        absInput = document.createElement('input');
        absInput.type = 'checkbox';
        absInput.disabled = !hasBone;
        absInput.checked = this.motionBlocks.isBoneAbsolute(boneName);
        absInput.setAttribute('aria-label', `${label} absolute rotation`);
        absInput.addEventListener('change', () => {
          this.motionBlocks.setBoneAbsolute(boneName, absInput.checked);
          for (const c of cardControls) {
            const degrees = this.motionBlocks.getBoneRotation(boneName, c.axis);
            c.slider.value = String(degrees);
            c.value.textContent = `${degrees}°`;
          }
          card.classList.toggle('is-absolute', absInput.checked);
          onEdit?.();
        });
        absLabel.append(absInput, document.createTextNode('Abs'));
        header.append(title, absLabel);
        card.appendChild(header);
      } else {
        card.appendChild(title);
      }
      for (const axis of ['x', 'y', 'z']) {
        const row = document.createElement('div');
        row.classList.add('dbg-slider-row');

        const axisLabel = document.createElement('label');
        axisLabel.textContent = axis.toUpperCase();
        axisLabel.classList.add('dbg-label');

        const slider = document.createElement('input');
        slider.type = 'range';
        slider.className = 'debug-slider bone-rotation-slider';
        slider.min = '-180';
        slider.max = '180';
        slider.step = 'any';
        slider.value = String(this.motionBlocks.getBoneRotation(boneName, axis));
        slider.disabled = !hasBone;
        slider.setAttribute('aria-label', `${label} ${axis.toUpperCase()} rotation in degrees`);

        const value = document.createElement('span');
        value.textContent = `${slider.value}°`;
        value.classList.add('dbg-value');

        axisLabel.htmlFor = slider.id = `debug-${boneName}-${axis}`;
        slider.addEventListener('input', () => {
          this.motionBlocks.setBoneRotation(boneName, axis, Number(slider.value));
          const degrees = this.motionBlocks.getBoneRotation(boneName, axis);
          slider.value = String(degrees);
          value.textContent = `${degrees}°`;
          onEdit?.();
        });

        row.append(axisLabel, slider, value);
        card.appendChild(row);
        const control = { slider, value, boneName, axis, absInput, card };
        cardControls.push(control);
        controls.push(control);
      }

      grid.appendChild(card);
    }

    group.appendChild(grid);
    section.appendChild(group);
    return controls;
  },

  _addEyelidOpennessControls(section) {
    const heading = document.createElement('div');
    heading.textContent = 'Eyelid Openness';
    heading.classList.add('dbg-heading');
    section.appendChild(heading);

    const hint = document.createElement('div');
    hint.textContent = '0% is closed, 100% is open. Left and right values override the bilateral setting.';
    hint.classList.add('dbg-hint');
    section.appendChild(hint);

    const grid = document.createElement('div');
    grid.classList.add('dbg-stack');
    const controls = [];
    const availableExpressions = new Set(this.expressionManager.getAvailableExpressions());
    const hasExpression = (name) => availableExpressions.has(name);

    for (const [side, label, expression] of [
      ['both', 'Both Eyelids', 'blink'],
      ['left', 'Left Eyelid', 'blinkLeft'],
      ['right', 'Right Eyelid', 'blinkRight'],
    ]) {
      const card = document.createElement('div');

      const row = document.createElement('div');
      row.classList.add('dbg-slider-head');

      const labelElement = document.createElement('label');
      labelElement.textContent = label;
      labelElement.classList.add('dbg-bone-title');

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.className = 'debug-slider eyelid-openness-slider';
      slider.min = '0';
      slider.max = '100';
      slider.step = '1';
      slider.value = String(Math.round(this.motionBlocks.getEyelidOpenness(side) * 100));
      slider.disabled =
        side === 'both'
          ? !hasExpression('blink') && !hasExpression('blinkLeft') && !hasExpression('blinkRight')
          : !hasExpression(expression);
      slider.setAttribute('aria-label', `${label} openness percentage`);

      const value = document.createElement('span');
      value.textContent = `${slider.value}%`;
      value.classList.add('dbg-value');

      labelElement.htmlFor = slider.id = `debug-eyelid-${side}`;
      slider.addEventListener('input', () => {
        const openness = Number(slider.value) / 100;
        this.motionBlocks.setEyelidOpenness(side, openness);
        value.textContent = `${slider.value}%`;

        if (side === 'both') {
          for (const control of controls) {
            if (control.side === 'left' || control.side === 'right') {
              control.slider.value = slider.value;
              control.value.textContent = `${slider.value}%`;
            }
          }
        }
      });

      row.append(labelElement, value);
      card.append(row, slider);
      grid.appendChild(card);
      controls.push({ side, slider, value });
    }

    section.appendChild(grid);
    return controls;
  },

  _addIrisSizeControls(section) {
    const heading = document.createElement('div');
    heading.textContent = 'Iris Size';
    heading.classList.add('dbg-heading');
    section.appendChild(heading);

    const hint = document.createElement('div');
    hint.textContent = 'Adjust each eye independently. 100% is the model’s original size.';
    hint.classList.add('dbg-hint');
    section.appendChild(hint);

    const grid = document.createElement('div');
    grid.classList.add('dbg-stack');
    const controls = [];
    for (const [side, labelText] of [
      ['left', 'Left Iris'],
      ['right', 'Right Iris'],
    ]) {
      const card = document.createElement('div');

      const row = document.createElement('div');
      row.classList.add('dbg-slider-head');
      const label = document.createElement('label');
      label.textContent = labelText;
      label.classList.add('dbg-bone-title');

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.className = 'debug-slider iris-size-slider';
      slider.min = '50';
      slider.max = '150';
      slider.step = '1';
      slider.value = String(Math.round(this.motionBlocks.irisJelly.controls[`${side}Scale`] * 100));
      slider.disabled = !this.motionBlocks.irisJelly.hasIrisMeshes(side);
      slider.setAttribute('aria-label', `${labelText} size percentage`);

      const value = document.createElement('span');
      value.textContent = `${slider.value}%`;
      value.classList.add('dbg-value');
      label.htmlFor = slider.id = `debug-iris-size-${side}`;
      slider.addEventListener('input', () => {
        this.motionBlocks.irisJelly.setControls({ [`${side}Scale`]: Number(slider.value) / 100 });
        value.textContent = `${slider.value}%`;
      });

      row.append(label, value);
      card.append(row, slider);
      grid.appendChild(card);
      controls.push({ side, slider, value });
    }

    section.appendChild(grid);
    return controls;
  },
};
