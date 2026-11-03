# ClickFlow side panel

Purpose: a focused browser automation companion for people who want to delegate browser tasks. The primary action is describing a task and reviewing a proposed plan. This milestone is UI only, with explicitly labeled preview behavior and no connection to browser data or automation services.

Direction: a quiet, tool-like light interface with an ink wordmark, soft violet action color, and a custom cursor/relay mark. Considered a dense dark console; chose a light conversational panel for readability in a narrow browser sidebar. No stock imagery or external assets are needed.

Layout: a 420px panel in a neutral preview canvas; full viewport width at small sizes. Header, two view tabs, example-page context, scrollable workspace, fixed-in-panel composer. The workspace contains a welcome state and three practical task starters. Activity starts empty and stores only tasks explicitly saved in the preview.

Tokens: canvas #eeedf2, surface #ffffff, workspace #faf9fc, ink #25242d, muted #72707d, accent #6e56cf, accent-soft #f0ebff, border #eae8ef. System sans typography, 30px welcome heading, 14px body, 12px secondary, 4px spacing scale. Radius: 8px controls, 12px cards, 18px composer, 20px preview shell. Focus: 3px violet outline with 3px offset. All icon controls have accessible names.

Motion: restrained CSS only. User-triggered panels fade/translate 4px over 160ms, buttons respond over 140ms. Reduced motion removes movement and transitions. No autoplay or decorative loops.

UI states: prompt entry, context toggle, plan preview, saved task, empty activity, saved activity, settings dialog, task reset, character-limit feedback. No fake execution, backend, extension permissions, account connection, or publication.

Quality: browser-check desktop, 768px, 390px and 320px layouts; keyboard, settings dismissal, prompt submission, activity persistence, context toggle, long input and reduced motion. No dependencies or build step.
