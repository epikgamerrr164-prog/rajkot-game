/** Touch state is separate from keyboard state, so releasing one input cannot release the other. */
export const touchInput = {
  x: 0, y: 0, sprint: false,
  steer: 0, throttle: 0, brake: false, handbrake: false,
};

export function resetTouchInput(): void {
  Object.assign(touchInput, { x: 0, y: 0, sprint: false, steer: 0, throttle: 0, brake: false, handbrake: false });
}

export function isMobileDevice(): boolean {
  return matchMedia('(pointer: coarse)').matches ||
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
