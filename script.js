/**
 * The Expressive Kettle — State Machine, Input Combinations & Layered Feedback
 *
 * Tracks three user inputs (water level slider, lid toggle, power switch)
 * plus implicit error repetition (errorStreak 1..3) to produce expressive
 * visual, physical, and acoustic responses.
 */

// ============================================================================
// Constants & Thresholds
// ============================================================================
const WATER_MIN = 25;
const WATER_MAX = 85;
const AMBIENT_TEMP = 22;
const BOIL_TEMP = 100;
const COOLDOWN_MS = 2500;

// ============================================================================
// Internal Application State
// ============================================================================
const state = {
  waterLevel: 55,        // 0 - 100 (%)
  isLidClosed: true,     // true = closed, false = open
  isHeating: false,      // true while actively boiling
  isBoiled: false,       // true after reaching 100°C
  temperature: AMBIENT_TEMP,
  errorStreak: 0,        // 0 = calm, 1 = nudge, 2 = impatient, 3 = grumpy lockout
  activeError: null,     // current error key or null
  isCoolingDown: false,  // true during Level 3 lockout
  soundEnabled: true
};

let heatIntervalId = null;
let coolIntervalId = null;
let cooldownTimeoutId = null;
let lastWaterSoundTime = 0;

// ============================================================================
// DOM References
// ============================================================================
const body = document.body;
const statusMessage = document.getElementById('statusMessage');
const patienceMeter = document.getElementById('patienceMeter');
const kettleStage = document.getElementById('kettleStage');
const kettleAssembly = document.getElementById('kettleAssembly');
const kettleLidSvg = document.getElementById('kettleLidSvg');
const waterFillGroup = document.getElementById('waterFillGroup');
const svgTempText = document.getElementById('svgTempText');

const waterSlider = document.getElementById('waterSlider');
const waterReadout = document.getElementById('waterReadout');
const lidToggle = document.getElementById('lidToggle');
const lidReadout = document.getElementById('lidReadout');
const powerBtn = document.getElementById('powerBtn');
const powerBtnLabel = document.getElementById('powerBtnLabel');
const powerReadout = document.getElementById('powerReadout');
const soundToggleBtn = document.getElementById('soundToggleBtn');

// ============================================================================
// Lightweight Web Audio Tactile Sound Effects (Zero external files)
// ============================================================================
let audioCtx = null;

function getAudioCtx() {
  if (!state.soundEnabled) return null;
  if (!audioCtx) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return null;
    audioCtx = new AudioContext();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
  return audioCtx;
}

function playTone({ freq, endFreq = freq, duration = 0.08, type = 'sine', gain = 0.06, delay = 0 }) {
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    const start = ctx.currentTime + delay;

    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    const filter = ctx.createBiquadFilter();

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1200, start);

    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + duration);
    }

    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(gain, start + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc.connect(filter);
    filter.connect(env);
    env.connect(ctx.destination);

    osc.start(start);
    osc.stop(start + duration + 0.02);
  } catch (err) {
    // Gracefully ignore if Web Audio is blocked
  }
}

function playSwitchClick(turningOn) {
  playTone({
    freq: turningOn ? 240 : 170,
    endFreq: turningOn ? 110 : 85,
    duration: 0.055,
    type: 'triangle',
    gain: 0.07
  });
}

function playLidClack(closed) {
  playTone({
    freq: closed ? 165 : 220,
    endFreq: closed ? 88 : 290,
    duration: 0.065,
    type: 'sine',
    gain: 0.065
  });
}

function playWaterDrop() {
  const now = performance.now();
  if (now - lastWaterSoundTime < 95) return;
  lastWaterSoundTime = now;
  const pitch = 380 + state.waterLevel * 3.2;
  playTone({
    freq: pitch,
    endFreq: pitch * 1.25,
    duration: 0.045,
    type: 'sine',
    gain: 0.025
  });
}

function playEscalationCue(level) {
  if (level === 1) {
    playTone({ freq: 320, endFreq: 260, duration: 0.09, type: 'triangle', gain: 0.055 });
  } else if (level === 2) {
    playTone({ freq: 310, endFreq: 240, duration: 0.08, type: 'triangle', gain: 0.065 });
    playTone({ freq: 290, endFreq: 210, duration: 0.1, type: 'triangle', gain: 0.065, delay: 0.1 });
  } else {
    playTone({ freq: 185, endFreq: 115, duration: 0.18, type: 'sawtooth', gain: 0.045 });
    playTone({ freq: 155, endFreq: 95, duration: 0.22, type: 'triangle', gain: 0.055, delay: 0.13 });
  }
}

function playBoilComplete() {
  // Mechanical kettle switch pop + warm cozy two-note chime
  playTone({ freq: 200, endFreq: 95, duration: 0.05, type: 'triangle', gain: 0.06 });
  playTone({ freq: 523.25, duration: 0.35, type: 'sine', gain: 0.065, delay: 0.08 });
  playTone({ freq: 659.25, duration: 0.5, type: 'sine', gain: 0.065, delay: 0.22 });
}

function playReliefSound() {
  playTone({ freq: 294, endFreq: 392, duration: 0.14, type: 'sine', gain: 0.04 });
}

// ============================================================================
// Core Control Flow: Evaluate Input Combinations
// ============================================================================
function evaluateReadiness() {
  const isEmpty = state.waterLevel === 0;
  const isLow = state.waterLevel < WATER_MIN;
  const isFull = state.waterLevel > WATER_MAX;
  const isLidOpen = !state.isLidClosed;

  if (isLow && isLidOpen) {
    return { valid: false, errorType: 'both-low-lid', waterBad: true, lidBad: true };
  } else if (isFull && isLidOpen) {
    return { valid: false, errorType: 'both-full-lid', waterBad: true, lidBad: true };
  } else if (isEmpty) {
    return { valid: false, errorType: 'empty', waterBad: true, lidBad: false };
  } else if (isLow) {
    return { valid: false, errorType: 'low-water', waterBad: true, lidBad: false };
  } else if (isFull) {
    return { valid: false, errorType: 'overfill', waterBad: true, lidBad: false };
  } else if (isLidOpen) {
    return { valid: false, errorType: 'lid-open', waterBad: false, lidBad: true };
  }

  return { valid: true, errorType: null, waterBad: false, lidBad: false };
}

function getErrorMessage(errorType, level) {
  switch (level) {
    case 1:
      switch (errorType) {
        case 'empty':
          return 'Psst — the kettle is completely dry! Add water past the MIN line.';
        case 'low-water':
          return 'A bit thirsty! Add water above the MIN line before boiling.';
        case 'overfill':
          return 'Whoa, slightly over the MAX line — pour a splash out first.';
        case 'lid-open':
          return 'Hold on, the lid is still open! Shut it before switching on.';
        case 'both-low-lid':
          return 'Two quick fixes: add water past MIN and close the lid!';
        case 'both-full-lid':
          return 'Water is above MAX and the lid is open!';
      }
      break;

    case 2:
      switch (errorType) {
        case 'empty':
        case 'low-water':
          return 'Still too low! Dry-boiling will scorch my heating coil.';
        case 'overfill':
          return 'Still overfilled! If I boil now, hot water will spill everywhere.';
        case 'lid-open':
          return 'Steam is going to escape everywhere — please close my lid!';
        case 'both-low-lid':
          return 'Still dry AND wide open! Fix both before pressing again.';
        case 'both-full-lid':
          return 'Still too full AND lid open! Help me out here!';
      }
      break;

    case 3:
      switch (errorType) {
        case 'empty':
        case 'low-water':
          return 'Nope! Refusing to dry-boil. Taking a 2.5s breather — add water!';
        case 'overfill':
          return 'Too risky! Locking the switch briefly until you lower the water.';
        case 'lid-open':
          return 'I refuse to boil topless! Taking a pause until you close the lid.';
        case 'both-low-lid':
        case 'both-full-lid':
          return 'Still not ready! Pausing the switch until both issues are fixed.';
      }
      break;
  }

  return 'Check water level and lid position first.';
}

// ============================================================================
// Animation Helpers (Re-trigger CSS keyframes cleanly on repeated clicks)
// ============================================================================
function triggerKettleAnimation(className) {
  const animClasses = ['anim-nudge-1', 'anim-rattle-2', 'anim-shake-3', 'anim-success-pop'];
  kettleAssembly.classList.remove(...animClasses);
  void kettleAssembly.offsetWidth; // Force reflow so repeated presses replay animation
  kettleAssembly.classList.add(className);
}

function triggerLidSplash() {
  kettleStage.classList.remove('anim-splash');
  void kettleStage.offsetWidth;
  kettleStage.classList.add('anim-splash');
}

// ============================================================================
// Heating & Cooling Timers
// ============================================================================
function stopAmbientCooling() {
  if (coolIntervalId) {
    clearInterval(coolIntervalId);
    coolIntervalId = null;
  }
}

function startAmbientCooling() {
  stopAmbientCooling();
  if (state.temperature <= AMBIENT_TEMP) return;

  coolIntervalId = setInterval(() => {
    if (state.isHeating) {
      stopAmbientCooling();
      return;
    }
    state.temperature = Math.max(AMBIENT_TEMP, state.temperature - 1);
    render();
    if (state.temperature <= AMBIENT_TEMP) {
      stopAmbientCooling();
    }
  }, 650);
}

function stopHeating() {
  if (heatIntervalId) {
    clearInterval(heatIntervalId);
    heatIntervalId = null;
  }
  state.isHeating = false;
}

function startHeating() {
  stopAmbientCooling();
  clearCooldown();

  state.errorStreak = 0;
  state.activeError = null;
  state.isBoiled = false;
  state.isHeating = true;

  if (state.temperature >= BOIL_TEMP) {
    // Re-warming from boiled state drops slightly first for visible progress
    state.temperature = 92;
  }

  playSwitchClick(true);
  triggerKettleAnimation('anim-success-pop');
  statusMessage.textContent = 'Click! Warm and steady — heating your water now...';
  render();

  heatIntervalId = setInterval(() => {
    state.temperature = Math.min(BOIL_TEMP, state.temperature + 2);

    if (state.temperature >= 70 && state.temperature < BOIL_TEMP) {
      statusMessage.textContent = 'Simmering nicely... almost ready!';
    }

    if (state.temperature >= BOIL_TEMP) {
      finishBoiling();
      return;
    }

    render();
  }, 120);
}

function finishBoiling() {
  stopHeating();
  state.isBoiled = true;
  state.temperature = BOIL_TEMP;

  playBoilComplete();
  triggerKettleAnimation('anim-success-pop');
  statusMessage.textContent = 'Ding! 100°C — Water is boiled and ready for tea.';
  render();

  // Gently cool down if left sitting after a moment
  setTimeout(() => {
    if (!state.isHeating) {
      startAmbientCooling();
    }
  }, 3000);
}

function clearCooldown() {
  if (cooldownTimeoutId) {
    clearTimeout(cooldownTimeoutId);
    cooldownTimeoutId = null;
  }
  state.isCoolingDown = false;
}

// ============================================================================
// Event Handlers
// ============================================================================
function handlePowerPress() {
  if (state.isCoolingDown) return;

  // Toggle off if already heating
  if (state.isHeating) {
    stopHeating();
    playSwitchClick(false);
    statusMessage.textContent = 'Switched off early. Cooling back down.';
    startAmbientCooling();
    render();
    return;
  }

  const check = evaluateReadiness();

  if (check.valid) {
    startHeating();
    return;
  }

  // Invalid state combination -> Escalate across 3 levels
  state.isBoiled = false;
  state.errorStreak = Math.min(3, state.errorStreak + 1);
  state.activeError = check.errorType;

  playEscalationCue(state.errorStreak);

  if (check.lidBad) {
    triggerLidSplash();
  }

  switch (state.errorStreak) {
    case 1:
      triggerKettleAnimation('anim-nudge-1');
      break;
    case 2:
      triggerKettleAnimation('anim-rattle-2');
      break;
    case 3:
      triggerKettleAnimation('anim-shake-3');
      state.isCoolingDown = true;
      clearTimeout(cooldownTimeoutId);
      cooldownTimeoutId = setTimeout(() => {
        state.isCoolingDown = false;
        render();
      }, COOLDOWN_MS);
      break;
  }

  statusMessage.textContent = getErrorMessage(check.errorType, state.errorStreak);
  render();
}

function handleWaterChange(newLevel) {
  const previousLevel = state.waterLevel;
  state.waterLevel = Number(newLevel);
  playWaterDrop();

  // Pouring fresh water cools hot water slightly and resets "boiled" status
  if (state.waterLevel > previousLevel && state.temperature > AMBIENT_TEMP) {
    state.temperature = Math.max(AMBIENT_TEMP, state.temperature - 2);
  }
  if (state.isBoiled && Math.abs(state.waterLevel - previousLevel) > 0) {
    state.isBoiled = false;
  }

  // Safety shutoff if user drains/overfills mid-boil
  if (state.isHeating && (state.waterLevel < WATER_MIN || state.waterLevel > WATER_MAX)) {
    stopHeating();
    state.errorStreak = 1;
    state.activeError = state.waterLevel === 0 ? 'empty' : (state.waterLevel < WATER_MIN ? 'low-water' : 'overfill');
    playEscalationCue(2);
    triggerKettleAnimation('anim-rattle-2');
    statusMessage.textContent = 'Whoa! Water went out of safe range mid-boil — power cut!';
    startAmbientCooling();
    render();
    return;
  }

  reconcileErrorState();
  render();
}

function handleLidChange(closed) {
  state.isLidClosed = Boolean(closed);
  lidToggle.checked = state.isLidClosed;
  playLidClack(state.isLidClosed);

  // Safety shutoff if user opens lid while heating
  if (state.isHeating && !state.isLidClosed) {
    stopHeating();
    state.errorStreak = 1;
    state.activeError = 'lid-open';
    playEscalationCue(2);
    triggerKettleAnimation('anim-rattle-2');
    triggerLidSplash();
    statusMessage.textContent = 'Lid popped open mid-boil! Switched off so steam stays safe.';
    startAmbientCooling();
    render();
    return;
  }

  reconcileErrorState();
  render();
}

function reconcileErrorState() {
  if (state.isHeating) return;

  const check = evaluateReadiness();

  if (check.valid) {
    // User fixed the problem! Immediately forgive & calm down.
    if (state.errorStreak > 0 || state.isCoolingDown) {
      clearCooldown();
      state.errorStreak = 0;
      state.activeError = null;
      playReliefSound();
      triggerKettleAnimation('anim-success-pop');
      statusMessage.textContent = 'Much better! Water and lid look good — ready to boil.';
    } else if (!state.isBoiled) {
      statusMessage.textContent = 'Ready when you are. Press Start Boiling!';
    }
  } else {
    // Update active error highlight dynamically if user is currently in an error state
    if (state.errorStreak > 0) {
      state.activeError = check.errorType;
      statusMessage.textContent = getErrorMessage(check.errorType, state.errorStreak);
    } else if (!state.isBoiled) {
      // Gentle passive idle guidance before they even make a mistake
      if (check.errorType === 'empty' || check.errorType === 'low-water') {
        statusMessage.textContent = 'Water looks low — slide past MIN before starting.';
      } else if (check.errorType === 'overfill') {
        statusMessage.textContent = 'A little over MAX — bring water down slightly.';
      } else if (check.errorType === 'lid-open') {
        statusMessage.textContent = 'Lid is open — click the lid or toggle Closed to trap heat.';
      } else {
        statusMessage.textContent = 'Adjust water and close the lid when ready.';
      }
    }
  }
}

// ============================================================================
// Render UI to Match Current State
// ============================================================================
function render() {
  // 1. Sync Body State Classes
  body.classList.remove(
    'state-idle',
    'state-heating',
    'state-boiled',
    'state-error-1',
    'state-error-2',
    'state-error-3',
    'lid-open',
    'is-simmering',
    'err-water',
    'err-lid'
  );

  if (state.isHeating) {
    body.classList.add('state-heating');
  } else if (state.errorStreak > 0) {
    body.classList.add(`state-error-${state.errorStreak}`);
  } else if (state.isBoiled) {
    body.classList.add('state-boiled');
  } else {
    body.classList.add('state-idle');
  }

  if (!state.isLidClosed) {
    body.classList.add('lid-open');
  }

  if (state.isHeating && state.temperature >= 70) {
    body.classList.add('is-simmering');
  }

  // Highlight specific problem rings if currently in error state
  if (state.errorStreak > 0 && state.activeError) {
    const check = evaluateReadiness();
    if (check.waterBad) body.classList.add('err-water');
    if (check.lidBad) body.classList.add('err-lid');
  }

  // 2. Water Fill SVG Translation
  // Window spans y=128 (100%) to y=234 (0%), height = 106
  const waterY = state.waterLevel === 0
    ? 238
    : 234 - (state.waterLevel / 100) * 106;
  waterFillGroup.setAttribute('transform', `translate(0, ${waterY.toFixed(1)})`);

  // 3. Temperature Tag
  svgTempText.textContent = `${state.temperature}°C`;

  // 4. Water Readout Badge
  let waterTag = 'Just Right';
  let waterWarn = false;
  if (state.waterLevel === 0) {
    waterTag = 'Empty';
    waterWarn = true;
  } else if (state.waterLevel < WATER_MIN) {
    waterTag = 'Too Low';
    waterWarn = true;
  } else if (state.waterLevel > WATER_MAX) {
    waterTag = 'Too Full';
    waterWarn = true;
  }
  waterReadout.textContent = `${state.waterLevel}% · ${waterTag}`;
  waterReadout.classList.toggle('is-warn', waterWarn);
  waterReadout.classList.toggle('is-ok', !waterWarn);

  // 5. Lid Readout Badge
  lidReadout.textContent = state.isLidClosed ? 'Closed' : 'Open';
  lidReadout.classList.toggle('is-warn', !state.isLidClosed);
  lidReadout.classList.toggle('is-ok', state.isLidClosed);

  // 6. Patience Meter Visibility (only appears once user triggers errors)
  patienceMeter.hidden = state.errorStreak === 0;

  // 7. Power Button & Status Badge
  powerBtn.disabled = state.isCoolingDown;
  if (state.isCoolingDown) {
    powerBtnLabel.textContent = 'Cooling Off...';
    powerReadout.textContent = 'Locked (Lv 3)';
    powerReadout.classList.add('is-warn');
    powerReadout.classList.remove('is-ok');
  } else if (state.isHeating) {
    powerBtnLabel.textContent = 'Stop Boiling';
    powerReadout.textContent = 'Heating';
    powerReadout.classList.remove('is-warn', 'is-ok');
  } else if (state.isBoiled) {
    powerBtnLabel.textContent = 'Re-boil';
    powerReadout.textContent = 'Boiled!';
    powerReadout.classList.remove('is-warn');
    powerReadout.classList.add('is-ok');
  } else {
    powerBtnLabel.textContent = 'Start Boiling';
    powerReadout.textContent = state.errorStreak > 0 ? `Warning Lv ${state.errorStreak}` : 'Standby';
    powerReadout.classList.toggle('is-warn', state.errorStreak > 0);
    powerReadout.classList.remove('is-ok');
  }
}

// ============================================================================
// Wire Up Event Listeners
// ============================================================================
waterSlider.addEventListener('input', (event) => {
  handleWaterChange(event.target.value);
});

lidToggle.addEventListener('change', (event) => {
  handleLidChange(event.target.checked);
});

// Direct click/keyboard interaction on the SVG kettle lid itself!
kettleLidSvg.addEventListener('click', () => {
  handleLidChange(!state.isLidClosed);
});

kettleLidSvg.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    handleLidChange(!state.isLidClosed);
  }
});

powerBtn.addEventListener('click', handlePowerPress);

soundToggleBtn.addEventListener('click', () => {
  state.soundEnabled = !state.soundEnabled;
  soundToggleBtn.setAttribute('aria-pressed', String(state.soundEnabled));
  soundToggleBtn.setAttribute('title', state.soundEnabled ? 'Sound: On' : 'Sound: Muted');
  if (state.soundEnabled) {
    playSwitchClick(true);
  }
});

// Initial render
render();
