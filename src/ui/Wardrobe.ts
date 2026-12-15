import { OUTFIT_PRESETS, OUTFIT_SLOT_DEFS, type OutfitColors } from '../player/OutfitConfig';

export function installWardrobe(get: () => OutfitColors, set: (change: Partial<OutfitColors>) => boolean) {
  const open = document.createElement('button');
  open.className = 'mission-btn';
  open.textContent = 'Outfit (K)';
  document.getElementById('btn-settings')!.before(open);
  const panel = document.createElement('section');
  panel.id = 'wardrobe';
  panel.className = 'hud-card';
  panel.hidden = true;
  panel.innerHTML = `
    <header><h3>Wardrobe</h3><button class="mission-btn">Done (K)</button></header>
    <div class="looks"></div>
    <div class="garments"></div>
    <label><input type="checkbox" name="contrastSleeves">Contrast sleeve tee</label>
    <label><input type="checkbox" name="washedDenim">Faded jeans</label>
    <label><input type="checkbox" name="contrastToes">Toe-cap sneakers</label>
    <small role="status">Changes save on this device</small>`;
  document.querySelector('.hud-root')!.append(panel);
  const refresh = () => {
    const colors = get();
    panel.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(input => {
      input.checked = Boolean(colors[input.name as keyof OutfitColors]);
    });
    for (const slot of OUTFIT_SLOT_DEFS) {
      const row = panel.querySelector(`[data-slot="${slot.id}"]`)!;
      row.querySelector('input')!.value = colors[slot.id];
      row.querySelectorAll('button').forEach(b =>
        b.setAttribute('aria-pressed', String(b.value === colors[slot.id])));
    }
  };
  const apply = (change: Partial<OutfitColors>) => {
    panel.querySelector('small')!.textContent = set(change) ? 'Saved on this device' : 'Storage unavailable · preview only';
    refresh();
  };
  panel.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(input => {
    input.onchange = () => apply({ [input.name]: input.checked });
  });
  for (const preset of OUTFIT_PRESETS) {
    const button = document.createElement('button');
    button.className = 'mission-btn';
    button.textContent = preset.name;
    button.onclick = () => apply(preset.colors);
    panel.querySelector('.looks')!.append(button);
  }
  for (const slot of OUTFIT_SLOT_DEFS) {
    const row = document.createElement('div');
    row.dataset.slot = slot.id;
    row.innerHTML = `<label>${slot.label}<input type="color" aria-label="Custom ${slot.label} color"></label>`;
    row.querySelector('input')!.oninput = () => apply({ [slot.id]: row.querySelector('input')!.value });
    for (const swatch of slot.swatches) {
      const button = document.createElement('button');
      button.title = `${slot.label}: ${swatch.name}`;
      button.setAttribute('aria-label', button.title);
      button.style.backgroundColor = button.value = swatch.hex;
      button.onclick = () => apply({ [slot.id]: swatch.hex });
      row.append(button);
    }
    panel.querySelector('.garments')!.append(row);
  }
  function toggle() {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      if (document.pointerLockElement) document.exitPointerLock();
      refresh();
    } else open.blur();
  }
  open.onclick = panel.querySelector('button')!.onclick = toggle;
  panel.onwheel = e => e.stopPropagation();
  window.addEventListener('keydown', e => {
    if (e.repeat || e.target instanceof HTMLInputElement && e.target.type === 'text') return;
    if (e.code === 'KeyK' || (!panel.hidden && e.code === 'Escape')) toggle();
  });
}
