// ============================================================
// TIMER CONTROLLER
// Client-side countdown based on Firebase phaseStartedAt
// Host triggers phase transitions; all clients render locally
// ============================================================

class TimerController {
  constructor() {
    this.interval = null;
    this.onTick = null;
    this.onExpire = null;
  }

  start({ duration, phaseStartedAt, onTick, onExpire, isHost = false }) {
    this.stop();
    this.onTick = onTick;
    this.onExpire = onExpire;

    this.interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - phaseStartedAt) / 1000);
      const remaining = Math.max(0, duration - elapsed);

      if (this.onTick) this.onTick(remaining);

      if (remaining <= 0) {
        this.stop();
        // Only host triggers the actual phase transition
        if (isHost && this.onExpire) this.onExpire();
      }
    }, 500);
  }

  stop() {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }

  formatTime(seconds) {
    const m = Math.floor(seconds / 60).toString().padStart(2, '0');
    const s = (seconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }
}

const timerController = new TimerController();
