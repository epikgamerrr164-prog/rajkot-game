/** Automatic gearbox with hysteresis and torque interruption during shifts. */
export class Transmission {
  gear = 1;
  rpm = 0.16;
  shiftRemaining = 0;
  private readonly thresholds = [0, 22, 44, 72, 105, 145];

  update(dt: number, speedKmh: number, throttle: number, reverse: boolean): boolean {
    this.shiftRemaining = Math.max(0, this.shiftRemaining - dt);
    let changed = false;
    if (reverse) this.gear = -1;
    else {
      if (this.gear < 1) this.gear = 1;
      if (this.shiftRemaining === 0) {
        if (this.gear < 5 && speedKmh > this.thresholds[this.gear]) {
          this.gear++;
          changed = true;
        } else if (this.gear > 1 && speedKmh < this.thresholds[this.gear - 1] - 7) {
          this.gear--;
          changed = true;
        }
      }
    }
    if (changed) this.shiftRemaining = 0.2;
    const span = reverse ? 30 : this.thresholds[Math.max(1, this.gear)];
    const target = Math.min(1, Math.max(0.14, speedKmh / span * 0.75 + Math.abs(throttle) * 0.15));
    this.rpm += (target - this.rpm) * (1 - Math.exp(-9 * dt));
    return changed;
  }

  get torqueScale() {
    return this.shiftRemaining > 0 ? 0.15 : [1, 1, 0.82, 0.68, 0.56, 0.46][Math.max(1, this.gear)];
  }
}
