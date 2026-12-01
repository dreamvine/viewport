# Viewport — XY Space Synth

A single-page instrument: you sit in a spaceship cockpit looking out at space, and one XY pad
drives both the sound and the starfield. Plain HTML/CSS/JS, Web Audio API, and Canvas 2D — no
frameworks. Vite is only used as a dev server/bundler.

## Run it

```bash
npm install
npm run dev      # http://127.0.0.1:5391
npm run build    # static output in dist/
```

## How to play

- **Drag** on the pad (mouse, trackpad click-drag, or touch). Two-finger **scroll** on a trackpad
  also nudges the puck. **Arrow keys** move it when the pad is focused; Space/Enter toggles audio.
- **Start / Stop** fades the master and suspends the audio context cleanly.
- **Upload WAV** turns any WAV into a granular voice that follows the same pad. It plays on its
  own by default. Switch between **WAV only**, **Mix** (with a Synth ↔ WAV balance slider), and
  **Synths only**.
- **In key** (on by default): the WAV is pitch-tracked once on load (YIN), and each grain is
  retuned to the nearest note of the current synth chord when mixing, or to D natural minor when
  the WAV plays alone. Unpitched material such as drums or noise passes through unchanged.

## The mapping

`deriveParams(x, y)` in `src/audio.js` is the single mapping used by both audio and visuals,
fed by the same frame-rate-independent smoothed position.

| Axis | Sound | Space |
| --- | --- | --- |
| X (left → right) | Filter cutoff 160 Hz → 9 kHz; crossfade Void (sub drone) → Nebula (saw pad) → Prism (glass sines); sample scan position | Star colour warm → icy, brightness, yaw/roll drift, warm → cool nebula |
| Y (bottom → top) | LFO rate & depth, resonance, reverb/delay send, arpeggio density; grain size, spray, octave shimmer | Warp speed and streak length, nebula haze (tracks reverb), warp bloom |

Arpeggio notes are scheduled ahead on the audio clock; each note's timestamp is queued and the
renderer flashes the stars when the audio clock reaches it, so flashes land on the notes.
Output loudness (RMS) also feeds star and nebula brightness.

## Files

- `index.html` — markup
- `src/style.css` — HUD styling
- `src/audio.js` — synth graph, scheduler, granular sampler, XY mapping
- `src/space.js` — starfield, nebula, cockpit frame
- `src/main.js` — pad input, smoothing, main loop
