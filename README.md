# LIFT & COAST

A serverless, browser-based formula racing game for the 2026 regulation era.

Real circuit layouts, a living racing line, skill-based driving physics, energy management, wheel-to-wheel AI, and a retro-modern art style. No database or server backend, and no mystery buttons that do not belong on a racing car.

**Save the juice. Send the apex.**

## The car

Every car, yours and the AI's, runs the same simulation (`lib/sim`), stepped at 240 Hz under a 60 Hz game tick:

- A planar vehicle model with four tyres: combined-slip magic-formula curves, load sensitivity, longitudinal and lateral load transfer, a limited-slip differential and per-wheel spin solved implicitly
- 2026-style power: ~400 kW ICE plus a 350 kW MGU-K that fades from 290 to 355 km/h, eight gears, ~0-100 km/h in 2.5 s and ~335 km/h flat out
- Aero with a high-downforce and a low-drag mode, slipstream behind another car and dirty air that costs downforce in corners
- Brakes to ~5 g at speed. ABS holds each wheel at a target slip (lower at the rear, and less when the tyre is also cornering) so full pedal stays straight; TC trims drive when a rear spins or slides
- Track banking, grade and crests, kerbs and runoff surfaces, and walls that are actually solid
- A car drawn at its simulated size: a 3.4 m wheelbase and 5.2 m long

## What is in the garage

- 30 real circuit layouts, including the 2026 calendar additions
- A minimum-curvature racing line using the full track width, with a speed profile from the car's own grip, and throttle, lift and brake zones
- A readable racing-line overlay with a thicker broadcast-style ribbon
- AI drivers with authored personalities for the whole 2026 grid (pace, braking, aggression, defence, consistency, tyre care, starts, wet skill): they follow at a safe stopping distance, attack down the inside, defend with one move, yield when beaten into a corner and make mistakes in line with their consistency. Rookie to Ace sets how much of the car's grip they use
- Eight-speed sequential manual gears with an auto-gear assist
- Energy harvesting, thermal-limited ERS modes, and Push-to-Pass deployment
- Lift-and-coast: coasting toward a corner with both pedals free trickles battery charge (a fraction of the braking rate), so backing off early is a real ERS-fuel strategy choice
- Engine braking on overrun, stronger at high rpm, fading out below walking pace
- Engineer view: the telemetry panel (4) now shows each wheel's slip live, tinted at the exact thresholds the traction control and ABS intervene at — so lockups and power-on spins are visible, not just felt
- Steering options (Controls → Steering): a return-rate slider for how quickly the wheel centres, a speed-sensitive lock toggle off for wheel drivers who want full lock at any speed, and an on-screen steering indicator bar for keyboard players to see exactly how much of the input range they are using
- Brake temperature dial on the MFD CAR page and the race engineer calling it out — a display meter of how hard you are working them (no effect on braking physics)
- Clear, cloudy, rain and Changeable weather (a seeded rain window with a forecast on the MFD and radio), with changing grip, drag, visibility, and track temperature
- Race strategy with fuel burn, fuel mass, tire age, tire temperature, blankets, five compounds (soft, medium, hard, intermediate, wet), and a drivable pit lane with a limiter, box, crew and repairs
- Fuel is real mass now, not a percent: a brimmed tank carries ~33 kg of extra body mass (the same 15% ratio a real F1 car runs), shedding across the stint so the car gets lighter, turns in more and brakes shorter as the race goes on
- A pit-stop release you take part in: the garage camera cuts in for the stop, and a clean release on the green light is worth up to 0.4 s off your race time
- Knockout qualifying in the real F1 format: Q1/Q2/Q3 with eliminations between phases
- Track-derived 2026 overtake zones with race proximity and practice/qualifying access
- Race Ops telemetry, steward decisions, FIA-style penalties (5s/10s/drive-through/stop-go), license points, the 12-point race ban, invalid laps, and disqualification status
- Rolling instant replay with a synchronized TV camera, seek controls, and a speed trace
- Active Aero with high-downforce and low-drag modes
- Tire compounds, wear, grip changes, component damage (front wing, rear wing, floor, punctures), and per-wheel surface effects
- A sculpted car with livery bands, slotted wheel covers and wider rear tyres; rivals beyond 80 m swap to a single merged low-poly mesh, so a full grid costs fewer draw calls than before
- Marshal posts along every circuit whose flags wave yellow on the stretch before a stopped car and everywhere under the safety car or VSC (two draw calls, off on Low)
- A full F1-style HUD: timing tower, MFD pages, minimap, radio engineer, results and pause screens, chase-camera feel, sparks, spray, skid marks and braking boards
- Traction control, ABS, manual gears, and a toggleable racing line
- A car setup screen for your car only: ride height and aero trim for the Monza-versus-Monaco trade, a final drive that trades top speed against earlier shifts, and tyre pressure that trades peak grip against warm-up speed. Each has its own measured test, and the AI always runs the standard build
- Keyboard, gamepad, wheel, and adaptive phone touch controls with shaped steering and braking
- Three phone control layouts (Settings → Touch Controls): twin joysticks, tilt steering, or left/right pads with pedal buttons. Steering is on the left thumb and the pedals on the right, the way every mobile racer does it. Tilt asks for motion permission the first time (iOS requires a tap) and recentres to however you are holding the phone
- Chase, cockpit, helmet, T-cam, TV broadcast, orbit, replay, and rewind cameras, with live side mirrors, plus a garage camera that cuts in automatically while you are in the box
- Practice, qualifying (one-shot, open, or knockout Q1-Q3), quick races, and full championship weekends. Championship practice has three programmes (drive through 10 racing-line gates, two consistent clean laps, beat a mid-grid reference lap), each worth team reputation, plus per-round team objectives. Season setup picks the weekend format (full, quali + race, race only) and optional sprint weekends (every 4th round: a 2-lap sprint from your qualifying grid, 8-1 points); the fastest lap in the top ten scores a point
- Multiplayer rooms with synchronized timing and race-control telemetry at 30Hz snapshots for smooth wheel-to-wheel racing. The lobby shows every rider's car colour, whether they are loaded, and a measured ping; the leader's track and lap pick is shown to everyone and the start waits for the room to be ready. A guest can request a rematch, losing the host classifies the race where it stands instead of dropping you at the menu, and the host's safety car and VSC are broadcast to the room
- Ghost laps, personal bests, sector timing, a delta timer, and a compact F1-style tower. The time-trial picker lets you race your personal best, the next-faster rival, or the world record. Every new best lap you post comes with its ghost (10 Hz, int16-packed and gzipped, ~15-40 KB); a downloaded ghost is decoded and checked against the circuit before it is raced
- A post-race debrief with the classification, a lap chart, your lap times against the winner and your teammate, and your tyre stints, plus a whole-race replay: every car is recorded at 10 Hz, and you can watch the race back from TV or chase cameras, follow any driver, scrub a timeline with your highlights marked (overtakes, contacts, the fastest lap, the start and the finish) or play just the highlights reel
- A Garage career profile built from every race you finish (starts, wins, podiums, circuits, 20 milestones), a Daily Challenge (the same circuit, light and weather for everyone, with gold/silver/bronze medals and a streak), season-end contract offers from teams your reputation earns, and a four-drill Driving School
- Settings are split into six tabs (Controls, Assists, Gameplay, Display, Audio, Data) with a five-channel audio mixer, race HUD size and panel options, and a colour-blind palette. Q/E (LB/RB) switch tabs on any screen with tabs
- Pre-race tyre strategy advice in the Grand Prix setup for races of five laps or more (an estimate from the tyre model)
- Photo mode colour grades (Natural, Warm, Cool, Mono, Film) that are baked into the saved image
- Procedural trackside architecture, barriers, flora, kerbs, gravel, paved runoff, and grass
- Madrid banking at T12 and Zandvoort's Hugenholtzbocht cross-slope
- Synthesized Web Audio: a V6 hybrid engine voiced over a real F1 rev range, audible ignition-cut upshifts and rev-match downshifts, lift-and-coast turbo whoosh and overrun crackle, MGU-K whine, tyres, wind and impacts
- Night races (pick Night in session setup): moonlit sky and stars, floodlight masts around the circuit, a headlight, and a rear light on every car
- Safety car and virtual safety car (Settings: Off / Rare / Frequent): scripted periods plus a VSC when a car stops on track. Everyone is held to a speed ceiling (137 km/h behind the safety car, 198 km/h under a VSC) with no overtaking, the field closes up behind the leader, and a safety car leads the pack until it comes in
- Race control for passing under a flag: complete a pass while a yellow, VSC or safety car is in force and the stewards warn you twice before it becomes a time penalty that escalates from +5s to +15s. A car you only went past because it pitted, stopped or is a lap down does not count

The game is entirely client-side. Your setups, championship, best laps, and preferences stay in the browser unless you export a save.

## The racing line

`lib/sim/raceLine.ts` builds the line from the circuit's centreline and real widths: a minimum-curvature path (projected Gauss-Seidel on the lateral offset, coarse to fine), then a forward/backward speed pass inside the car's friction circle, including banking and crests. The AI drives that line; the overlay, braking boards, safety car and practice gates show the same one.

## Race Ops

Open the Race Ops panel during a session to change weather, ERS mode, strategy mode, and compound. Request a pit service with `O`, arm 2026 overtake mode with `X`, pause singleplayer with `P`, and toggle instant replay with `J`. The panel shows fuel, tire temperature, grip, overtake state, steward decisions, penalties, and a rolling speed trace.

Weather is shared by the track, player, and AI. Rain reduces grip and increases drag while the scene adds rain particles, lower visibility, and a darker atmospheric feel. Overtake zones are derived from long, low-curvature sections of each circuit. In a race they activate only within one second of the car ahead; in practice and qualifying they can be armed throughout the zone.

## Penalties and the super-license

Track limits follow the FIA ladder: three warnings, then a black-and-white flag, then escalating time penalties for repeat offenses (+5s, +10s, a drive-through, a stop-go). Unsafe rejoins and pit-lane speeding are drive-through penalties. Every penalty carries super-license points, and a driver who collects 12 points in a season receives an automatic race ban. The five red start lights illuminate one by one, then extinguish - lights out and away we go.

## Pit stops, tyres and weather

Circuits with room for one get a drivable pit lane. Press `O` to request a stop, peel off into the lane before the start line (the limiter holds 80 km/h), and stop in the green box: the crew changes tyres, refuels and repairs any damage (a broken front wing adds time). Street circuits with no room keep the old marked service window. Tyres are `1` soft, `2` medium, `3` hard, `4` intermediate, `6` wet; inters peak on a damp track and wets on a soaked one, and both overheat on a dry track. Choose **Changeable** weather in session setup for a seeded rain window announced on the MFD weather page and by the engineer.

The camera cuts to the garage while you are in the box, so you watch the crew work rather than a wall. When they finish, the lollipop goes green and you have just over a second to hit `7`: a quick reaction takes up to 0.4 s off your race time, a slow one tapers to nothing, and pressing before the light burns costs 0.4 s and the credit with it. It is a timing game only — it can hand time back or take it away, and never changes how the car drives. Turn it off under **Settings > Pit stops**.

Flashbacks are unlimited (hold `R`, up to 15 seconds back, with a scrub bar). Damage can be Off, Reduced or Simulation in Settings.

In races of five laps or more each AI car makes one stop around half distance: it leaves the racing line for the lane, parks in its own box for a few seconds, and rejoins with a small pace bonus for fresh tyres (the AI's on-track driving is untouched; the lane run is scripted). Drive-through and stop-go penalties are served in the pit lane on circuits that have one (drive through it, or hold still in your box for 10 s); the time charge is refunded once served, and stays as a time penalty if you never serve it or the circuit has no lane.

## Controls

| Action | Keyboard | Gamepad or wheel |
| --- | --- | --- |
| Throttle | `W` or `ArrowUp` | Right trigger or pedal |
| Brake | `S` or `ArrowDown` | Left trigger or pedal |
| Steer | `A` / `D` or arrow keys | Left stick or wheel |
| Push-to-Pass | `Shift` | Assign as a button if supported |
| Shift up | `Q` | Assign as a button if supported |
| Shift down | `Z` | Assign as a button if supported |
| Rewind | Hold `R` | Assign as a button if supported |
| Auto-gear toggle | `G` | Assign as a button if supported |
| Traction control | `T` | Assign as a button if supported |
| ABS | `B` | Assign as a button if supported |
| Racing line | `L` | Assign as a button if supported |
| Active Aero | `E` | Assign as a button if supported |
| Camera (includes helmet view) | `C` | Assign as a button if supported |
| Side mirrors | `N` | Mirror button in the HUD/touch deck |
| Tires | `1` `2` `3` `4` `6` (soft, medium, hard, inter, wet; `5` is reverse) | Assign as buttons if supported |
| Mute | `M` | Assign as a button if supported |
| Race Ops panel | `H` | Header click |
| Overtake arm | Hold `X` | Assign as a button if supported |
| Pit request | `O` | Race Ops button |
| Pause singleplayer | `P` | Resume button |
| Instant replay | `J` | Race Ops button |
| ERS mode | `I` | Race Ops button |
| Strategy mode | `Y` | Race Ops button |
| Weather cycle | `U` | Race Ops button |

ABS and traction control are assists, not driving eras. Turn them off when you want to feel the consequences.

On a phone, the race automatically adapts to the orientation. Portrait mode gives the game the upper portion of the screen and places analog steering and pedal sticks in a lower control deck. Landscape mode keeps the full game view and overlays the sticks in the lower corners. The touch deck also provides Overtake, ERS, side-mirror, pause, and replay actions.

## Development

Install dependencies and start the local server:

```bash
npm install
npm run dev
```

Open `http://localhost:3000`, choose a circuit and session, and press Drive. The home screen stores garage choices, race settings, weather, and lighting preferences locally.

Run the normal checks with:

```bash
npm test
npm run lint
npx tsc --noEmit
npm run build
```

When changing the car or the AI, `runHeadlessRace` in `lib/sim/headless.ts` runs a whole field from the game's grid without rendering (22 cars, 5 laps in a few seconds) and reports lap times, overtakes, contacts, recoveries and time off track. `tests/sim/` pins the car's acceleration, top speed, braking and coasting, the racing line, and a keyboard-driven lap through the player's real control path.

## Track data

Circuit geometry comes from the `bacinger/f1-circuits` dataset under the MIT license. Raw polylines live in `data/tracks/raw/`. The processed files in `data/tracks/*.json` are built by projecting the source lon/lat path into a local meter plane, fitting a centripetal Catmull-Rom spline, and resampling it at a fixed arc-length interval.

Track widths come from the vendored `TUMFTM/racetrack-database` files. The build aligns the width frame to the processed centerline with a deterministic ICP fit, then transfers the real per-point width. Monaco's narrow street sections use authored width ranges where no satellite width file exists.

The bacinger outlines are coarse in places (Singapore's turn 1 among them), so where an official position trace is vendored in `data/tracks/raw/trace/` the build fits it to the outline (rigid ICP, then a clamped lateral correction) and uses its corner shapes. Singapore's source polyline also ran the wrong way and is reversed.

Elevation comes from Copernicus DEM GLO-90 samples with a 2D blend around the circuit. The blend is deliberate: a DEM cannot distinguish the two arms of a crossover, so Suzuka's bridge and Monaco's overlapping sections need a shared hillside. Cars drive on a terrain height field built from that profile, not on a flat plane with a pretty texture.

To rebuild every processed circuit:

```bash
npm run build:track
```

To add a circuit, place its raw GeoJSON in `data/tracks/raw/`, add it to `scripts/build-track.mts` and register its id and display name in `lib/tracks/registry.ts`. If an official position trace exists, vendor it in `data/tracks/raw/trace/` and add the direction to `tests/trackDirection.test.ts`.

## Stack

- Next.js App Router
- React and TypeScript
- Three.js through React Three Fiber
- The project's own vehicle simulation (`lib/sim`)
- Zustand for client state
- Vitest for unit, geometry, physics, and AI tests

## Deployment

The project is ready for Vercel or any static Node host. The game runs client-side; the only optional server pieces are the public Time Trial leaderboard and accounts, which need `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (without them the leaderboard simply stays empty and everything else works). Shared Time Trial ghosts live in a `ghosts` table (`supabase/migrations/20261014000000_ghosts.sql`, apply it with `supabase db push`); without it the rival and world-record options just stay unavailable. Multiplayer rooms use PeerJS peer-to-peer connections. The race route loads circuit data in the browser, while the menu route stays light.

## Support

If the project earns a coffee, you can support it here:

[donatr.ee/hussain](https://donatr.ee/hussain/)

## Legal

Lift & Coast is an unofficial fan game. It is not affiliated with or endorsed by Formula One, the FIA, any team, driver, or circuit. See `NOTICE` for the full disclaimer and third-party data licenses.
