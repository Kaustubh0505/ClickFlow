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
