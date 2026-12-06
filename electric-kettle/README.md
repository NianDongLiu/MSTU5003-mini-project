# The Expressive Kettle — Feeling Through Function

A hand-drawn sketchbook interactive simulation exploring how an everyday appliance can communicate layered, expressive feedback without becoming visually cluttered.

## How to Run
- Open [index.html](index.html) directly in any modern browser, or serve the `electric-kettle/` folder via a local HTTP server (or paste into CodePen).
- Toggle the sound button in the top-right corner if you want tactile Web Audio cues (clicks, water drops, warnings, and boil chime).

## Inputs & Control Flow
The kettle tracks **three explicit inputs** plus **repeated mistake escalation**:
1. **Water Level (`input[type="range"]`)**: `0%`–`100%` (safe boiling range is `25%`–`85%`, marked `MIN` and `MAX` on the kettle window).
2. **Lid Position (`input[type="checkbox"]` or clicking the kettle lid directly)**: `Open` / `Closed`.
3. **Power Switch (`button`)**: Attempts to boil, cancels active heating, or escalates warnings if inputs are invalid.

### Layered Reactions
- **Satisfying Path (`25%–85%` water + closed lid + Power)**: Warm base glow, rising bubbles, gentle simmering tremble at `70°C+`, rising steam curls, and a cozy chime at `100°C`.
- **3-Level Escalation on Repeated Unfixed Presses**:
  - **Level 1**: Polite nudge, `?` + sweat drop doodle, single kettle tilt.
  - **Level 2**: Impatient warning, `!!` doodle, faster rattle, furrowed brows.
  - **Level 3**: Grumpy refusal, stormy scribble doodle, heavy shake, and a temporary `2.5s` safety cooldown lock (which immediately clears if you fix the water or lid!).
- **Mid-Boil Safety Interrupt**: Draining/overfilling water or opening the lid while heating immediately cuts power and alerts you.
