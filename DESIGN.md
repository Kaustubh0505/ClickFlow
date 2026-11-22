# ClickFlow interface

ClickFlow helps people carry out tasks on the current page. Its floating assistant keeps the website visible while the side panel holds settings, command history and consequential-action review.

## Floating assistant

The character sits above a 260-pixel white task bar. The violet accent matches the side panel. The robot is the drag handle and panel shortcut. The text field, Run, Stop, expand and hide controls have separate hit areas. At narrow widths the host fits the visible viewport. The browser toolbar restores a dismissed widget.

The local Rive state machine reflects the controller’s current step. Thinking accompanies reading and model requests, focused accompanies execution, and waiting accompanies review. Completion briefly changes the expression while the status preserves the model’s wording. A user stop returns the character to neutral. A failed animation leaves a packaged static icon and accessible status text.

Motion for React supplies drag feedback and interface transitions. The system reduced-motion preference gives a static expression and immediate movement. The character accepts Enter or Space to open the panel and arrow keys to move. Character credit and license are in [the asset attribution](assets/ATTRIBUTION.md).

## Side panel

The panel uses system typography, white surfaces, a soft-violet composer and a three-pixel keyboard focus outline. The extension attaches to one task in the background controller. Both the floating card and panel support confirmation and destination questions. The local panel and [launcher playground](http://127.0.0.1:3000/launcher-preview.html) use simulated state.

The palette uses ink #25242d, accent #6e56cf, light violet #f0ebff and background #faf9fc. Only the launcher bundles React, Motion and Rive. Build it with `npm ci` and `npm run build`.

The floating card is anchored to the robot center. It flips above at the bottom edge and shifts inward along the sides. A local pre-rendered violet-and-white 3D shell surrounds the licensed Rive face. Decision controls use deliberate activation and stay available in the scrollable card.

## Pixel bot view

The panel header offers Switch to bot. The floating interface uses the locally bundled pixel mascot at 64 pixels, a 260-pixel task box, existing system typography and violet controls. Render the character with pixelated image sampling. The robot anchors the card and provides dragging and keyboard movement. The card flips above at the lower viewport edge and keeps long reviews scrollable. A deliberate double-click or keyboard activation opens the shared panel. The background owns all execution state. Mode and composer drafts last for the browser session.

## Pixel expressions

Aligned local SVG face poses cover the original visor while retaining the PNG shell. Reading scans horizontally, thinking looks upward with a gentle tilt, and running uses focused eyes. Waiting has an attentive face and slow blink. Model-reported completion produces one brief bounce and smile before returning to idle. Failure uses a concerned face, and user cancellation returns to neutral. Motion owns the outer transform while the image and face share the same fixed pixel scale. Dragging, hidden hosts and reduced motion suspend movement. Missing face assets preserve the original mascot. Status text remains the accessible source of task progress.

## Audio feedback

Short sine-tone cues use shaped attack and release envelopes. The shared controller deduplicates events before a single offscreen player synthesizes them. The default volume is 20%. Higher-priority questions, completion reports and errors replace routine cues. No thinking loop or delayed queue is used. Settings includes mute, volume and a sound test. Visual progress and expressions remain available independently of playback.

## Product website

The static marketing page in `website/` uses an off-white canvas, dark ink system type and violet action controls. Its launch workspace is the main illustration and a playable local demo. Orbital line art belongs to the workspace cover, while the pixel assistant and its status identify each action. A two-column hero becomes a single reading column on phones. Cursor travel uses a short transform transition and changes to immediate placement when reduced motion is enabled.

Website motion uses the installed Motion vanilla API. Build its local bundle with `npm run build:website` before serving `website/`. Entrances run once, related cards stagger by 60 milliseconds, and demo playback owns action timing. Reduced motion immediately applies final visual states and removes smooth scrolling.
