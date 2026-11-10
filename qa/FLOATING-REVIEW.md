# Floating review and robot positioning

The floating widget now includes confirmation cards, destination clarification and command history. Its private connection can answer reviews on the exact active host tab/document. The runtime still owns the single-use approval, expiry, page comparison and final execution check.

Robot position is stored as version 2 center coordinates. Legacy top-left coordinates migrate using the previous widget geometry. Card growth never changes that anchor. Layout checks cover all corners at 1280×850, 390×844 and 320×480.

The 3D shell was generated with the built-in image tool and saved to assets/robot-3d.png. The prompt requested a transparent, glossy white ceramic robot with violet panels and a blank oval face. The existing licensed Rive character supplies the cropped animated expression. Original asset credit remains in assets/ATTRIBUTION.md.

Installed Chrome checks used the local confirmation demo with the panel closed. A live OpenRouter Send action paused in the widget and approval increased Sent locally from 0 to 1 with one history entry. Cancelling a Delete proposal left Deleted locally at 0 and reported cancellation before dispatch. Unknown destination clarification appeared directly below/above the robot with an unchecked Remember option.

The local browser preview also exposes simulated approval and destination states. Automated controller, provider, parser and geometry suites run through npm test. No real messages or transactions are involved in these fixtures.
Final verification passed 109 Node tests, JavaScript syntax checks, 14 browser confirmation checks, launcher isolation, reduced-motion rendering and failed-Rive fallback. The installed unknown-site flow accepted the supplied local URL and reported Destination opened after activation. Preview approval and destination controls were checked at 390 pixels. Browser zoom and simultaneous approval attempts from both installed interfaces remain manual verification gaps.
