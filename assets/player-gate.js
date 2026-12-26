(() => {
  // The play pages frame the game. A name gate inside that frame would sit over the game and take its
  // clicks, so a framed game page (see `embedded` below) keeps the form and chip hidden and only reports
  // playtime, which the library's Most popular order is built from.

  const css = document.createElement('style');
  css.textContent = `
    .dd-player-gate[hidden], .dd-player-chip[hidden] { display: none !important; }

    /* Frutiger Aero look (default). Every theme below only overrides these
       tokens, so the gate matches whichever theme the library page saved. */
    .dd-player-gate {
      --pg-gate-bg: #0879b8 url('/assets/frutiger-aero-ocean.webp') center / cover fixed;
      --pg-gate-color: #073654;
      --pg-gate-font: 16px/1.5 'Trebuchet MS', 'Segoe UI', sans-serif;
      --pg-deco: radial-gradient(circle at 18% 22%, #ffffff5c 0 3px, transparent 4px),
                 radial-gradient(circle at 30% 16%, #ffffff47 0 5px, transparent 6px),
                 radial-gradient(circle at 78% 78%, #ffffff4d 0 4px, transparent 5px),
                 radial-gradient(circle at 86% 30%, #ffffff38 0 7px, transparent 8px),
                 radial-gradient(circle at 64% 12%, #ffffff2e 0 10px, transparent 11px);
      --pg-card-bg: linear-gradient(120deg, #e0faffcc, #48b4e6a8 40%, #d1f7ffd8);
      --pg-card-border: 1px solid #ffffffeb;
      --pg-card-radius: 22px;
      --pg-card-shadow: 0 24px 70px #003e6b66, inset 0 0 0 1px #2b94b8aa, inset 0 2px 6px #fff;
      --pg-title-color: #08466e;
      --pg-title-shadow: 0 1px #fff;
      --pg-orb-bg: radial-gradient(ellipse at 35% 12%, white, #75e6ff 30%, #008dc9 65%, #0768a9);
      --pg-dot-bg: linear-gradient(#f1ffff, #69b8dc);
      --pg-content-bg: linear-gradient(135deg, #f7fefff2, #e4f6ffef 60%, #eefff7f2);
      --pg-content-border: 1px solid #ffffffd9;
      --pg-content-shadow: inset 0 1px 4px #176d8b1f;
      --pg-h1-color: #056ca4;
      --pg-h1-shadow: 0 1px #fff, 0 3px 8px #0e7b9a33;
      --pg-h1-size: clamp(1.5rem, 5vw, 2rem);
      --pg-h1-font: inherit;
      --pg-h1-transform: none;
      --pg-h1-spacing: normal;
      --pg-text-color: #35536a;
      --pg-note-bg: linear-gradient(#fffdf5, #ffefc4);
      --pg-note-border: 1px solid #e9c46a;
      --pg-note-color: #7a5300;
      --pg-ban-bg: linear-gradient(135deg, #ffffffef, #e6f8ffff);
      --pg-ban-border: 1px solid #8fc9df;
      --pg-ban-color: #073654;
      --pg-label-color: #075e88;
      --pg-label-shadow: 0 1px #fff;
      --pg-input-bg: #fff;
      --pg-input-border: 1px solid #7fb8cf;
      --pg-input-color: #0a3550;
      --pg-focus: #0b7fb5;
      --pg-btn-bg: linear-gradient(#edffdc, #abe86a 48%, #6cbd31 49%, #b7eb62);
      --pg-btn-color: #174c15;
      --pg-btn-border: 2px solid #fff;
      --pg-btn-radius: 10px;
      --pg-btn-shadow: 0 5px 12px #15734c45, inset 0 0 0 1px #419c29, inset 0 2px 5px #fff;
      --pg-btn-text-shadow: 0 1px #e4ffd3;
      --pg-btn-hover-filter: brightness(1.06);
      --pg-error-color: #a51f1f;
      --pg-hint-color: #4b6a7d;
      --pg-chip-bg: linear-gradient(#f7fffff2, #cfeeffe6 48%, #b9e6f7e6 49%, #e8fffff2);
      --pg-chip-color: #08466e;
      position: fixed; inset: 0; z-index: 2147483000; display: grid; place-items: center;
      padding: 20px; overflow: auto;
      background: var(--pg-gate-bg);
      font: var(--pg-gate-font);
      color: var(--pg-gate-color);
    }
    .dd-player-gate::before {
      content: ''; position: absolute; inset: 0; pointer-events: none;
      background: var(--pg-deco);
    }
    .dd-player-card {
      position: relative; z-index: 1; width: min(100%, 460px); margin: auto; padding: 6px;
      border: var(--pg-card-border); border-radius: var(--pg-card-radius);
      background: var(--pg-card-bg);
      backdrop-filter: blur(14px);
      box-shadow: var(--pg-card-shadow);
    }
    .dd-player-titlebar {
      display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 7px 14px;
      color: var(--pg-title-color); text-shadow: var(--pg-title-shadow);
      font-size: 12px; font-weight: bold; letter-spacing: .3px;
    }
    .dd-player-orb {
      width: 26px; height: 26px; flex-shrink: 0; border: 1px solid white; border-radius: 50%;
      background: var(--pg-orb-bg);
      box-shadow: 0 2px 5px #00679a80;
    }
    .dd-player-dots { display: flex; gap: 5px; margin-left: auto; }
    .dd-player-dots i {
      width: 17px; height: 9px; border: 1px solid var(--pg-title-color); border-radius: 5px;
      background: var(--pg-dot-bg);
    }
    .dd-player-content {
      padding: 22px 26px 26px; border: var(--pg-content-border); border-radius: 15px;
      background: var(--pg-content-bg);
      box-shadow: var(--pg-content-shadow);
    }
    .dd-player-card h1 {
      margin: 0 0 10px; font-size: var(--pg-h1-size); line-height: 1.15;
      font-family: var(--pg-h1-font); font-weight: 900;
      letter-spacing: var(--pg-h1-spacing); text-transform: var(--pg-h1-transform);
      color: var(--pg-h1-color); text-shadow: var(--pg-h1-shadow);
    }
    .dd-player-card p { margin: 0 0 16px; color: var(--pg-text-color); }
    .dd-player-note {
      padding: 10px 12px; border: var(--pg-note-border); border-radius: 10px;
      color: var(--pg-note-color) !important; background: var(--pg-note-bg);
      box-shadow: inset 0 1px #fff;
    }
    .dd-player-ban {
      margin: 0; padding: 18px 20px; border: var(--pg-ban-border); border-radius: 12px;
      color: var(--pg-ban-color) !important; background: var(--pg-ban-bg);
      box-shadow: inset 0 1px #fff, 0 2px 8px #0a5c7a1f;
      font-size: 1.08rem; line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere;
    }
    .dd-player-card label {
      display: block; margin-bottom: 6px; font-weight: bold;
      color: var(--pg-label-color); text-shadow: var(--pg-label-shadow);
    }
    .dd-player-card input, .dd-player-card button {
      width: 100%; min-height: 46px; border-radius: 10px; font: inherit;
    }
    .dd-player-card input {
      padding: 9px 12px; border: var(--pg-input-border); color: var(--pg-input-color);
      background: var(--pg-input-bg); box-shadow: inset 0 2px 4px #0a5c7a1f;
    }
    .dd-player-card input:focus-visible { outline: 3px solid var(--pg-focus); outline-offset: 2px; }
    .dd-player-hint {
      margin: 8px 0 0 !important; font-size: .82rem; color: var(--pg-hint-color) !important;
    }
    .dd-player-card button {
      margin-top: 14px; border: var(--pg-btn-border); border-radius: var(--pg-btn-radius);
      color: var(--pg-btn-color); font-weight: bold; text-shadow: var(--pg-btn-text-shadow);
      cursor: pointer; background: var(--pg-btn-bg); box-shadow: var(--pg-btn-shadow);
      transition: filter .15s;
    }
    .dd-player-card button:hover { filter: var(--pg-btn-hover-filter); }
    .dd-player-card button:focus-visible { outline: 3px solid var(--pg-focus); outline-offset: 3px; }
    .dd-player-card button:disabled { opacity: .65; cursor: wait; filter: none; }
    .dd-player-error {
      min-height: 1.5em; margin-top: 10px !important;
      color: var(--pg-error-color) !important; font-weight: bold;
    }
    .dd-player-chip {
      position: fixed; right: 12px; bottom: 12px; z-index: 2147482000;
      padding: 8px 13px; border: var(--pg-chip-border, 1px solid #ffffffd9); border-radius: 999px;
      color: var(--pg-chip-color);
      font: bold 12px/1.3 'Trebuchet MS', 'Segoe UI', sans-serif;
      background: var(--pg-chip-bg);
      box-shadow: 0 4px 14px #00527640, inset 0 1px #fff;
    }

    /* Pink & Green Aero */
    html[data-theme="pink"] .dd-player-gate {
      --pg-gate-bg: radial-gradient(125% 90% at 12% 0%, rgba(255, 214, 236, 0.95) 0%, rgba(255, 244, 250, 0.55) 45%, rgba(214, 250, 228, 0.92) 100%),
                     linear-gradient(180deg, #ffe9f4 0%, #dcf7e8 100%);
      --pg-gate-color: #3b172a;
      --pg-deco: radial-gradient(circle at 12% 18%, #ffffffc4 0 4px, transparent 5px),
                 radial-gradient(circle at 84% 24%, #ffffff9e 0 6px, transparent 7px),
                 radial-gradient(circle at 70% 84%, #ffffff9e 0 5px, transparent 6px),
                 radial-gradient(circle at 24% 76%, #f7b6d8b0 0 7px, transparent 8px);
      --pg-card-bg: linear-gradient(135deg, rgba(255, 255, 255, 0.82) 0%, rgba(255, 214, 234, 0.62) 100%);
      --pg-card-border: 2px solid rgba(255, 255, 255, 0.95);
      --pg-card-radius: 18px;
      --pg-card-shadow: 0 14px 44px rgba(255, 100, 170, 0.35), inset 0 2px 5px rgba(255, 255, 255, 0.95);
      --pg-title-color: #3d1428;
      --pg-title-shadow: 0 1px 1px rgba(255, 255, 255, 0.85);
      --pg-orb-bg: radial-gradient(ellipse at 35% 12%, #fff, #ffb6d8 30%, #ff52a4 68%, #d9237c);
      --pg-dot-bg: linear-gradient(#fff, #ff9ecd);
      --pg-content-bg: linear-gradient(135deg, rgba(255, 255, 255, 0.58), rgba(255, 235, 245, 0.32));
      --pg-content-border: 1px solid rgba(255, 255, 255, 0.95);
      --pg-content-shadow: inset 0 1px 4px rgba(255, 120, 180, 0.18);
      --pg-h1-color: #c0266f;
      --pg-h1-shadow: 0 1px 3px rgba(255, 255, 255, 0.9);
      --pg-h1-size: clamp(1.6rem, 5.4vw, 2.1rem);
      --pg-text-color: #5b2740;
      --pg-note-bg: linear-gradient(#fff7fb, #ffe3f1);
      --pg-note-border: 1px solid #ffb0d3;
      --pg-note-color: #7a2450;
      --pg-ban-bg: linear-gradient(135deg, rgba(255, 255, 255, 0.95), #ffeaf4);
      --pg-ban-border: 1px solid #ffb0d3;
      --pg-ban-color: #5b1f3f;
      --pg-label-color: #a12760;
      --pg-input-border: 1px solid #ff9ecd;
      --pg-input-color: #3d1428;
      --pg-focus: #d9237c;
      --pg-btn-bg: linear-gradient(180deg, #fff, #ffe3f1 45%, #ff9ecd 50%, #ff52a4 85%, #d9237c);
      --pg-btn-color: #fff;
      --pg-btn-border: 2px solid rgba(255, 255, 255, 0.95);
      --pg-btn-shadow: 0 8px 20px rgba(200, 60, 120, 0.4), inset 0 2px 4px #fff, inset 0 -2px 6px rgba(0, 0, 0, 0.2);
      --pg-btn-text-shadow: 0 1px 2px rgba(90, 10, 50, 0.7);
      --pg-error-color: #b0155a;
      --pg-hint-color: #8a4569;
      --pg-chip-bg: linear-gradient(rgba(255, 255, 255, 0.94), #ffe3f1);
      --pg-chip-color: #a12760;
    }

    /* Retro PS2 */
    html[data-theme="ps2"] .dd-player-gate {
      --pg-gate-bg: linear-gradient(rgba(2, 6, 18, 0.55), rgba(2, 6, 18, 0.8)),
                     repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.04) 0 1px, rgba(0, 0, 0, 0) 1px 3px),
                     url('/assets/ps2-boot-background.png') center / cover fixed;
      --pg-gate-color: #e5ecff;
      --pg-gate-font: 16px/1.5 Tahoma, Verdana, sans-serif;
      --pg-deco: none;
      --pg-card-bg: linear-gradient(110deg, rgba(4, 9, 23, 0.95) 0%, rgba(19, 58, 128, 0.9) 100%);
      --pg-card-border: 1px solid #779cd4;
      --pg-card-radius: 0;
      --pg-card-shadow: 6px 6px 0 rgba(0, 0, 0, 0.5), 0 0 30px rgba(23, 105, 183, 0.25);
      --pg-title-color: #f3f6ff;
      --pg-title-shadow: none;
      --pg-orb-bg: radial-gradient(ellipse at 35% 12%, #dcebff, #4f8fe6 35%, #123f8f 70%, #061430);
      --pg-dot-bg: linear-gradient(#c3d5f4, #3d5a8c);
      --pg-content-bg: linear-gradient(180deg, rgba(8, 14, 30, 0.6) 0%, rgba(2, 5, 12, 0.8) 100%);
      --pg-content-border: 1px solid #3d5a8c;
      --pg-content-shadow: none;
      --pg-h1-color: #eef5ff;
      --pg-h1-shadow: 0 0 16px rgba(112, 169, 255, 0.53);
      --pg-h1-size: clamp(1.4rem, 4.6vw, 1.85rem);
      --pg-h1-font: Tahoma, Verdana, sans-serif;
      --pg-h1-spacing: 0.02em;
      --pg-text-color: #c3d5f4;
      --pg-note-bg: linear-gradient(#2b2408, #4a3a06);
      --pg-note-border: 1px solid #e9c46a;
      --pg-note-color: #ffe9a3;
      --pg-ban-bg: rgba(5, 11, 26, 0.92);
      --pg-ban-border: 1px solid #3d5a8c;
      --pg-ban-color: #c3d5f4;
      --pg-label-color: #9fb9e6;
      --pg-label-shadow: none;
      --pg-input-bg: #050b1a;
      --pg-input-border: 1px solid #3d5a8c;
      --pg-input-color: #e5ecff;
      --pg-focus: #86b7ff;
      --pg-btn-bg: linear-gradient(180deg, #263e6e 0%, #0c142c 100%);
      --pg-btn-color: #f3f6ff;
      --pg-btn-border: 1px solid #8199bd;
      --pg-btn-radius: 2px;
      --pg-btn-shadow: 3px 3px 0 rgba(0, 0, 0, 0.4);
      --pg-btn-text-shadow: none;
      --pg-btn-hover-filter: brightness(1.18);
      --pg-error-color: #ff9b9b;
      --pg-hint-color: #9fb9e6;
      --pg-chip-bg: rgba(6, 12, 28, 0.9);
      --pg-chip-color: #c3d5f4;
    }

    /* Xbox 360 */
    html[data-theme="dark"] .dd-player-gate {
      --pg-gate-bg: radial-gradient(120% 92% at 8% -4%, rgba(124, 255, 26, 0.3) 0%, rgba(58, 168, 0, 0.14) 24%, rgba(0, 0, 0, 0) 56%),
                     radial-gradient(85% 70% at 94% 104%, rgba(57, 255, 20, 0.14) 0%, rgba(0, 0, 0, 0) 60%),
                     linear-gradient(180deg, #000000 0%, #020402 44%, #000000 100%);
      --pg-gate-color: #e6ffd6;
      --pg-deco: none;
      --pg-card-bg: linear-gradient(180deg, rgba(19, 32, 10, 0.96) 0%, rgba(4, 9, 2, 0.98) 46%, #000000 100%);
      --pg-card-border: 1px solid rgba(124, 255, 26, 0.5);
      --pg-card-radius: 3px;
      --pg-card-shadow: 0 0 0 1px #000, 0 0 28px rgba(124, 255, 26, 0.24), 0 18px 40px rgba(0, 0, 0, 0.9), inset 0 1px 0 rgba(200, 255, 150, 0.22);
      --pg-title-color: #e9ffd8;
      --pg-title-shadow: none;
      --pg-orb-bg: radial-gradient(ellipse at 35% 12%, #eaffd0, #8cff1a 35%, #4dbb00 70%, #0a2400);
      --pg-dot-bg: linear-gradient(#eaffd0, #2e6b00);
      --pg-content-bg: linear-gradient(180deg, rgba(10, 18, 6, 0.65) 0%, rgba(0, 0, 0, 0.75) 100%);
      --pg-content-border: 1px solid rgba(124, 255, 26, 0.3);
      --pg-content-shadow: none;
      --pg-h1-color: #e9ffd8;
      --pg-h1-shadow: 0 2px 0 rgba(0, 0, 0, 0.95), 0 0 24px rgba(124, 255, 26, 0.55);
      --pg-h1-size: clamp(1.4rem, 4.8vw, 1.9rem);
      --pg-h1-spacing: 0.06em;
      --pg-text-color: #c9e8ba;
      --pg-note-bg: linear-gradient(#1b2c10, #0c1607);
      --pg-note-border: 1px solid rgba(124, 255, 26, 0.35);
      --pg-note-color: #eaffd0;
      --pg-ban-bg: #0a1406;
      --pg-ban-border: 1px solid rgba(124, 255, 26, 0.35);
      --pg-ban-color: #dfffcd;
      --pg-label-color: #a6ff3d;
      --pg-label-shadow: none;
      --pg-input-bg: #030703;
      --pg-input-border: 1px solid rgba(124, 255, 26, 0.45);
      --pg-input-color: #e9ffd8;
      --pg-focus: #a6ff3d;
      --pg-btn-bg: linear-gradient(180deg, #1b2c10 0%, #0c1607 48%, #030703 100%);
      --pg-btn-color: #e9ffd8;
      --pg-btn-border: 1px solid rgba(124, 255, 26, 0.45);
      --pg-btn-radius: 3px;
      --pg-btn-shadow: 0 4px 14px rgba(0, 0, 0, 0.8), inset 0 1px 0 rgba(200, 255, 150, 0.2);
      --pg-btn-text-shadow: 0 0 10px rgba(124, 255, 26, 0.35);
      --pg-btn-hover-filter: brightness(1.15);
      --pg-error-color: #ff8a8a;
      --pg-hint-color: #93bd77;
      --pg-chip-bg: #0a1406;
      --pg-chip-border: 1px solid rgba(124, 255, 26, 0.4);
      --pg-chip-color: #bfe8a6;
    }

    /* Flesh */
    html[data-theme="flesh"] .dd-player-gate {
      --pg-gate-bg: radial-gradient(120% 78% at 50% -14%, rgba(255, 128, 128, 0.34) 0%, rgba(210, 40, 55, 0.1) 42%, rgba(0, 0, 0, 0) 70%),
                     radial-gradient(95% 65% at 50% 114%, rgba(52, 0, 6, 0.92) 0%, rgba(28, 0, 4, 0.35) 55%, rgba(0, 0, 0, 0) 78%),
                     linear-gradient(180deg, rgba(46, 3, 9, 0.45) 0%, rgba(16, 1, 4, 0.78) 100%),
                     url('/assets/flesh-skin.webp') center / cover fixed;
      --pg-gate-color: #ffdcd6;
      --pg-deco: none;
      --pg-card-bg: linear-gradient(180deg, rgba(255, 205, 200, 0.2) 0%, rgba(120, 10, 18, 0.2) 46%, rgba(30, 0, 4, 0.68) 100%),
                     url('/assets/flesh-skin.webp') center 30% / cover no-repeat;
      --pg-card-border: 2px solid rgba(255, 163, 158, 0.75);
      --pg-card-radius: 28px;
      --pg-card-shadow: 0 14px 38px rgba(0, 0, 0, 0.72), 0 0 34px rgba(190, 25, 40, 0.3), inset 0 2px 10px rgba(255, 225, 220, 0.3), inset 0 -18px 34px rgba(40, 0, 5, 0.85);
      --pg-title-color: #fff2ee;
      --pg-title-shadow: 0 1px 2px rgba(40, 0, 3, 0.9);
      --pg-orb-bg: radial-gradient(ellipse at 35% 12%, #ffd9d3, #c06063 35%, #8d2830 70%, #3a0509);
      --pg-dot-bg: linear-gradient(#ffd9d3, #6f1a22);
      --pg-content-bg: linear-gradient(180deg, rgba(255, 190, 182, 0.12) 0%, rgba(24, 0, 4, 0.34) 100%);
      --pg-content-border: 1px solid rgba(255, 150, 145, 0.35);
      --pg-content-shadow: inset 0 2px 8px rgba(40, 0, 4, 0.5);
      --pg-h1-color: #ffd7d1;
      --pg-h1-shadow: 0 2px 0 #43060c, 0 7px 9px rgba(0, 0, 0, 0.85);
      --pg-h1-size: clamp(1.7rem, 6vw, 2.5rem);
      --pg-h1-font: 'Impact', 'Haettenschweiler', 'Arial Black', sans-serif;
      --pg-h1-transform: uppercase;
      --pg-h1-spacing: 0.03em;
      --pg-text-color: #ffc1ba;
      --pg-note-bg: linear-gradient(180deg, rgba(255, 205, 200, 0.2), rgba(70, 6, 12, 0.8));
      --pg-note-border: 1px solid rgba(255, 150, 145, 0.6);
      --pg-note-color: #ffd9d2;
      --pg-ban-bg: rgba(40, 4, 8, 0.82);
      --pg-ban-border: 1px solid rgba(255, 150, 145, 0.45);
      --pg-ban-color: #ffd9d2;
      --pg-label-color: #ffb3ab;
      --pg-label-shadow: 0 1px 2px rgba(30, 0, 4, 0.7);
      --pg-input-bg: rgba(20, 2, 4, 0.85);
      --pg-input-border: 1px solid rgba(255, 163, 158, 0.7);
      --pg-input-color: #ffdcd6;
      --pg-focus: #ff9c94;
      --pg-btn-bg: linear-gradient(180deg, #e2a09a 0%, #c06063 42%, #8d2830 66%, #581016 100%);
      --pg-btn-color: #fff2ee;
      --pg-btn-border: 1.5px solid rgba(255, 205, 196, 0.85);
      --pg-btn-radius: 22px;
      --pg-btn-shadow: inset 0 2px 3px rgba(255, 232, 224, 0.65), inset 0 -4px 8px rgba(50, 0, 5, 0.7), 0 5px 14px rgba(0, 0, 0, 0.58), 0 0 16px rgba(200, 50, 60, 0.3);
      --pg-btn-text-shadow: 0 1px 2px rgba(40, 0, 3, 0.9);
      --pg-error-color: #ffb0a8;
      --pg-hint-color: #e0a49d;
      --pg-chip-bg: linear-gradient(rgba(255, 205, 200, 0.28), rgba(46, 2, 7, 0.9));
      --pg-chip-border: 1px solid rgba(255, 150, 145, 0.55);
      --pg-chip-color: #ffd9d2;
    }

    /* The Hub */
    html[data-theme="hub"] .dd-player-gate {
      --pg-gate-bg: radial-gradient(120% 70% at 50% -12%, rgba(255, 144, 0, 0.22) 0%, rgba(255, 144, 0, 0) 62%),
                     linear-gradient(180deg, #000000 0%, #0c0c0c 100%);
      --pg-gate-color: #ffffff;
      --pg-gate-font: 16px/1.5 'Arial Black', 'Helvetica Neue', Arial, sans-serif;
      --pg-deco: none;
      --pg-card-bg: #1a1a1a;
      --pg-card-border: 3px solid #ff9000;
      --pg-card-radius: 4px;
      --pg-card-shadow: 0 12px 30px rgba(0, 0, 0, 0.9);
      --pg-title-color: #ffffff;
      --pg-title-shadow: none;
      --pg-orb-bg: radial-gradient(ellipse at 35% 12%, #fff3e0, #ffb347 35%, #ff9000 70%, #b35f00);
      --pg-dot-bg: linear-gradient(#ffcf80, #ff9000);
      --pg-content-bg: #000000;
      --pg-content-border: 0;
      --pg-content-shadow: none;
      --pg-h1-color: #ff9000;
      --pg-h1-shadow: none;
      --pg-h1-size: clamp(1.4rem, 5vw, 1.95rem);
      --pg-h1-font: 'Arial Black', 'Helvetica Neue', Arial, sans-serif;
      --pg-h1-transform: lowercase;
      --pg-h1-spacing: -0.03em;
      --pg-text-color: #d8d8d8;
      --pg-note-bg: #241a00;
      --pg-note-border: 1px solid #ff9000;
      --pg-note-color: #ffcf80;
      --pg-ban-bg: #111111;
      --pg-ban-border: 1px solid #ff9000;
      --pg-ban-color: #ffb457;
      --pg-label-color: #ffb457;
      --pg-label-shadow: none;
      --pg-input-bg: #000000;
      --pg-input-border: 1.5px solid #ff9000;
      --pg-input-color: #ffffff;
      --pg-focus: #ff9000;
      --pg-btn-bg: #ff9000;
      --pg-btn-color: #000000;
      --pg-btn-border: 1.5px solid #ff9000;
      --pg-btn-radius: 4px;
      --pg-btn-shadow: 0 3px 10px rgba(0, 0, 0, 0.75);
      --pg-btn-text-shadow: none;
      --pg-error-color: #ff7070;
      --pg-hint-color: #b0b0b0;
      --pg-chip-bg: #1a1a1a;
      --pg-chip-border: 1px solid #ff9000;
      --pg-chip-color: #ff9000;
    }

    /* Weezer Blue */
    html[data-theme="weezer"] .dd-player-gate {
      --pg-gate-bg: #189bcc;
      --pg-gate-color: #ffffff;
      --pg-gate-font: 16px/1.5 Rockwell, 'Roboto Slab', Georgia, serif;
      --pg-deco: none;
      --pg-card-bg: #ffffff;
      --pg-card-border: 0;
      --pg-card-radius: 0;
      --pg-card-shadow: none;
      --pg-title-color: #0d6e95;
      --pg-title-shadow: none;
      --pg-orb-bg: radial-gradient(ellipse at 35% 12%, #eaf9ff, #61c3e4 35%, #189bcc 72%, #0b5f7f);
      --pg-dot-bg: linear-gradient(#ffffff, #189bcc);
      --pg-content-bg: #ffffff;
      --pg-content-border: 0;
      --pg-content-shadow: none;
      --pg-h1-color: #189bcc;
      --pg-h1-shadow: none;
      --pg-h1-size: clamp(1.4rem, 4.8vw, 1.9rem);
      --pg-h1-font: Rockwell, 'Roboto Slab', 'Courier New', Georgia, serif;
      --pg-h1-spacing: 0.02em;
      --pg-text-color: #33506a;
      --pg-note-bg: #fff8d6;
      --pg-note-border: 2px solid #f0c419;
      --pg-note-color: #6b5200;
      --pg-ban-bg: #ffffff;
      --pg-ban-border: 2px solid #189bcc;
      --pg-ban-color: #0d6e95;
      --pg-label-color: #0d6e95;
      --pg-label-shadow: none;
      --pg-input-border: 2px solid #189bcc;
      --pg-input-color: #0d3550;
      --pg-focus: #189bcc;
      --pg-btn-bg: #189bcc;
      --pg-btn-color: #ffffff;
      --pg-btn-border: 2px solid #189bcc;
      --pg-btn-radius: 0;
      --pg-btn-shadow: none;
      --pg-btn-text-shadow: none;
      --pg-btn-hover-filter: brightness(1.08);
      --pg-error-color: #b03a3a;
      --pg-hint-color: #4b93ad;
      --pg-chip-bg: #189bcc;
      --pg-chip-border: 2px solid #ffffff;
      --pg-chip-color: #ffffff;
    }

    /* Modern */
    html[data-theme="modern"] .dd-player-gate {
      --pg-gate-bg: #f5f6f8;
      --pg-gate-color: #111318;
      --pg-gate-font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      --pg-deco: none;
      --pg-card-bg: #ffffff;
      --pg-card-border: 1px solid #e7e9ee;
      --pg-card-radius: 14px;
      --pg-card-shadow: 0 8px 24px rgba(17, 19, 24, 0.08);
      --pg-title-color: #111318;
      --pg-title-shadow: none;
      --pg-orb-bg: radial-gradient(ellipse at 35% 12%, #ffffff, #d5d8e0 45%, #9aa1ae 100%);
      --pg-dot-bg: linear-gradient(#f2f3f6, #c6cad2);
      --pg-content-bg: #ffffff;
      --pg-content-border: 0;
      --pg-content-shadow: none;
      --pg-h1-color: #111318;
      --pg-h1-shadow: none;
      --pg-h1-size: clamp(1.3rem, 4.6vw, 1.8rem);
      --pg-h1-font: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      --pg-text-color: #4b5563;
      --pg-note-bg: #fff8e6;
      --pg-note-border: 1px solid #f0d9a6;
      --pg-note-color: #6b5200;
      --pg-ban-bg: #ffffff;
      --pg-ban-border: 1px solid #e4e6eb;
      --pg-ban-color: #111318;
      --pg-label-color: #111318;
      --pg-label-shadow: none;
      --pg-input-border: 1px solid #d5d8e0;
      --pg-input-color: #111318;
      --pg-focus: #111318;
      --pg-btn-bg: #111318;
      --pg-btn-color: #ffffff;
      --pg-btn-border: 1px solid #111318;
      --pg-btn-radius: 10px;
      --pg-btn-shadow: none;
      --pg-btn-text-shadow: none;
      --pg-btn-hover-filter: brightness(1.15);
      --pg-error-color: #b42318;
      --pg-hint-color: #6b7280;
      --pg-chip-bg: #ffffff;
      --pg-chip-border: 1px solid #e4e6eb;
      --pg-chip-color: #111318;
    }

    /* Cardboard */
    html[data-theme="cardboard"] .dd-player-gate {
      --pg-gate-bg: radial-gradient(65% 45% at 16% 4%, rgba(150, 88, 40, 0.32), transparent 70%),
                    radial-gradient(55% 45% at 88% 88%, rgba(86, 100, 92, 0.22), transparent 72%),
                    repeating-linear-gradient(25deg, rgba(0, 0, 0, 0.35) 0 1px, transparent 1px 13px),
                    linear-gradient(180deg, #1d1811 0%, #0a0907 100%);
      --pg-gate-color: #d9c8a4;
      --pg-gate-font: 16px/1.5 'Trebuchet MS', 'Lucida Console', monospace;
      --pg-deco: repeating-linear-gradient(115deg, rgba(255, 255, 255, 0.05) 0 1px, transparent 1px 9px);
      --pg-card-bg: repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.07) 0 2px, rgba(0, 0, 0, 0.3) 2px 5px, rgba(0, 0, 0, 0) 5px 10px),
                    linear-gradient(160deg, #4a4136 0%, #2f2820 55%, #1a1611 100%);
      --pg-card-border: 3px solid #6f6049;
      --pg-card-radius: 0;
      --pg-card-shadow: 9px 9px 0 rgba(0, 0, 0, 0.72), inset 0 0 0 1px rgba(0, 0, 0, 0.55);
      --pg-title-color: #d9c8a4;
      --pg-title-shadow: 1px 1px 0 #000;
      --pg-orb-bg: radial-gradient(ellipse at 35% 12%, #e2d3b1, #b35b2e 40%, #4a2413 74%, #120c07);
      --pg-dot-bg: linear-gradient(#b5a07a, #3a332a);
      --pg-content-bg: linear-gradient(180deg, rgba(28, 23, 17, 0.6) 0%, rgba(10, 8, 6, 0.8) 100%);
      --pg-content-border: 2px solid #4a4134;
      --pg-content-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.55);
      --pg-h1-color: #e2d3b1;
      --pg-h1-shadow: 3px 3px 0 #000;
      --pg-h1-size: clamp(1.6rem, 5.6vw, 2.3rem);
      --pg-h1-font: 'Impact', 'Haettenschweiler', 'Arial Narrow', sans-serif;
      --pg-h1-transform: uppercase;
      --pg-h1-spacing: 0.04em;
      --pg-text-color: #bfae8e;
      --pg-note-bg: #241a0d;
      --pg-note-border: 2px solid #b35b2e;
      --pg-note-color: #e8c08c;
      --pg-ban-bg: #1a1611;
      --pg-ban-border: 2px solid #6f6049;
      --pg-ban-color: #d9c8a4;
      --pg-label-color: #c07a45;
      --pg-label-shadow: 1px 1px 0 #000;
      --pg-input-bg: #0d0b09;
      --pg-input-border: 2px solid #6f6049;
      --pg-input-color: #e6d8ba;
      --pg-focus: #b35b2e;
      --pg-btn-bg: linear-gradient(180deg, #a75c33 0%, #7a3f22 55%, #4a2413 100%);
      --pg-btn-color: #f3e7cc;
      --pg-btn-border: 2px solid #c07a45;
      --pg-btn-radius: 0;
      --pg-btn-shadow: 4px 4px 0 rgba(0, 0, 0, 0.8), inset 0 1px 0 rgba(255, 255, 255, 0.14);
      --pg-btn-text-shadow: 1px 1px 0 #000;
      --pg-btn-hover-filter: brightness(1.12);
      --pg-error-color: #e08a4e;
      --pg-hint-color: #a89a7d;
      --pg-chip-bg: #1a1611;
      --pg-chip-border: 2px solid #6f6049;
      --pg-chip-color: #d9c8a4;
    }

    /* DillDoe store themes: map the gate onto the shared theme tokens so it
       always matches the current photo, glass, font and radius. */
    html[data-theme] .dd-player-gate {
      --pg-gate-bg: var(--st-gate-bg);
      --pg-gate-color: var(--st-gate-text);
      --pg-gate-font: 16px/1.5 var(--st-font-body);
      --pg-deco: none;
      --pg-card-bg: var(--st-gate-card-bg);
      --pg-card-border: var(--st-gate-card-border);
      --pg-card-radius: var(--st-gate-radius);
      --pg-card-shadow: var(--st-gate-shadow);
      --pg-title-color: var(--st-gate-text);
      --pg-title-shadow: none;
      --pg-orb-bg: var(--st-gate-orb-bg);
      --pg-dot-bg: linear-gradient(var(--st-gate-accent), var(--st-gate-accent));
      --pg-content-bg: transparent;
      --pg-content-border: 1px solid transparent;
      --pg-content-shadow: none;
      --pg-h1-color: var(--st-gate-text);
      --pg-h1-shadow: none;
      --pg-h1-size: clamp(1.5rem, 5vw, 2rem);
      --pg-h1-font: var(--st-font-title);
      --pg-h1-transform: var(--st-heading-transform);
      --pg-h1-spacing: var(--st-heading-spacing);
      --pg-text-color: var(--st-gate-muted);
      --pg-note-bg: var(--st-surface-bg);
      --pg-note-border: var(--st-surface-border);
      --pg-note-color: var(--st-gate-text);
      --pg-ban-bg: var(--st-surface-bg);
      --pg-ban-border: var(--st-surface-border);
      --pg-ban-color: var(--st-gate-text);
      --pg-label-color: var(--st-gate-text);
      --pg-label-shadow: none;
      --pg-input-bg: var(--st-input-bg);
      --pg-input-border: var(--st-input-border);
      --pg-input-color: var(--st-input-color);
      --pg-focus: var(--st-gate-accent);
      --pg-btn-bg: var(--st-gate-btn-bg);
      --pg-btn-color: var(--st-gate-btn-color);
      --pg-btn-border: var(--st-gate-btn-border);
      --pg-btn-radius: var(--st-btn-radius);
      --pg-btn-shadow: var(--st-btn-shadow);
      --pg-btn-text-shadow: var(--st-btn-text-shadow);
      --pg-btn-hover-filter: brightness(1.06);
      --pg-error-color: var(--st-gate-accent);
      --pg-hint-color: var(--st-gate-muted);
      --pg-chip-bg: var(--st-menu-bg);
      --pg-chip-border: var(--st-menu-border);
      --pg-chip-color: var(--st-menu-color);
    }
    html[data-theme] .dd-player-gate::before { display: none; }
    html[data-theme] .dd-player-card {
      -webkit-backdrop-filter: blur(var(--st-gate-blur));
      backdrop-filter: blur(var(--st-gate-blur));
    }
    html[data-theme] .dd-player-card input { border-radius: var(--st-ghost-radius); }
    html[data-theme] .dd-player-chip { font-family: var(--st-font-body); border-radius: var(--st-chip-radius); }

    @media (max-width: 520px) {
      .dd-player-gate { padding: 12px; }
      .dd-player-content { padding: 18px 16px 20px; }
      .dd-player-titlebar { padding: 6px 10px; }
    }
    @media (prefers-reduced-motion: reduce) { .dd-player-card button { transition: none; } }
  `;
  document.head.append(css);

  const gate = document.createElement('div');
  gate.className = 'dd-player-gate';
  gate.innerHTML = `
    <section class="dd-player-card" role="dialog" aria-modal="true" aria-labelledby="dd-player-title">
      <div class="dd-player-titlebar">
        <span class="dd-player-orb" aria-hidden="true"></span>
        <span>DillDoe Player Setup</span>
        <span class="dd-player-dots" aria-hidden="true"><i></i><i></i><i></i></span>
      </div>
      <div class="dd-player-content">
        <h1 id="dd-player-title">Choose your player name</h1>
        <p class="dd-player-intro">Other players and games see this name, so use your real name or a nickname people will recognize — like “Alex”, “Apple”, or “Kya”. Use letters and spaces only; random typing such as “asdasd” is not accepted.</p>
        <p class="dd-player-ban" role="alert" hidden></p>
        <p class="dd-player-note" hidden></p>
        <form>
          <label for="dd-player-name">Real name or nickname</label>
          <input id="dd-player-name" name="username" minlength="2" maxlength="24" pattern="[\\p{L} ]{2,24}" autocomplete="nickname" autocapitalize="words" spellcheck="false" required>
          <p class="dd-player-hint">2–24 letters and spaces. Numbers and symbols are not allowed.</p>
          <button type="submit">Save my name</button>
          <p class="dd-player-error" role="status" aria-live="polite"></p>
        </form>
      </div>
    </section>
  `;
  document.body.append(gate);
  const chip = document.createElement('div');
  chip.className = 'dd-player-chip';
  chip.hidden = true;
  chip.setAttribute('aria-label', 'Current player');
  document.body.append(chip);

  const form = gate.querySelector('form');
  const input = gate.querySelector('input');
  const button = gate.querySelector('button');
  const message = gate.querySelector('.dd-player-error');
  const title = gate.querySelector('h1');
  const intro = gate.querySelector('.dd-player-intro');
  const note = gate.querySelector('.dd-player-note');
  const banCopy = gate.querySelector('.dd-player-ban');
  const defaultTitle = title.textContent;
  const defaultIntro = intro.textContent;
  const PLAYER_THEMES = new Set(['frutiger', 'pink', 'ps2', 'dark', 'flesh', 'hub', 'weezer', 'modern', 'cardboard']);
  const THEME_KEY = 'dilldoe-theme';
  let playerReady = false;
  let reportedTheme = '';
  let themeReportQueue = Promise.resolve();
  // Cloudflare Pages redirects /games/name.html to /games/name, so accept
  // both forms; otherwise the playtime reports never carry a game.
  // The play page (games/<Name>-play) frames the game page, which reports the playtime itself.
  const gameMatch = location.pathname.match(/^\/games\/([^/]+?)(?:\.html)?$/i);
  const isGamePage = Boolean(gameMatch) && !/-play$/i.test(gameMatch[1]);
  // A game shown inside a DillDoe page leaves the name form and player chip to that page.
  const embedded = (() => {
    try { return window.top !== window && window.top.location.origin === location.origin; } catch { return false; }
  })();
  if (embedded) gate.hidden = true;
  // The admin page shows this per game, so send a stable slug plus a readable
  // title instead of only the total playtime.
  const gameInfo = (() => {
    if (!gameMatch) return {};
    let slug;
    try { slug = decodeURIComponent(gameMatch[1]); } catch { return {}; }
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(slug)) return {};
    const pageTitle = document.title.replace(/\s*[|·—–-]\s*(?:Play.*|DillDoe).*$/i, '').trim();
    return { game: slug, gameTitle: (pageTitle || slug).slice(0, 80) };
  })();
  let playtimeTimer = 0;
  let playtimeQueue = Promise.resolve();

  async function request(url, options = {}) {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Player service is unavailable.');
    return result;
  }

  function currentTheme() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      return PLAYER_THEMES.has(saved) ? saved : 'frutiger';
    } catch (error) {
      return 'frutiger';
    }
  }

  function reportTheme(theme = currentTheme()) {
    if (!playerReady || !PLAYER_THEMES.has(theme) || theme === reportedTheme) return;
    reportedTheme = theme;
    themeReportQueue = themeReportQueue
      .then(() => request('/api/player/theme', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme }),
      }))
      .catch(() => { reportedTheme = ''; });
  }

  function reportPlaytime(active) {
    if (!playerReady || !isGamePage) return;
    playtimeQueue = playtimeQueue.then(() => request('/api/player/playtime', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active, ...gameInfo }),
      keepalive: !active,
    })).catch(() => {});
  }

  function syncPlaytime() {
    if (!playerReady || !isGamePage) return;
    clearInterval(playtimeTimer);
    if (document.visibilityState === 'visible') {
      reportPlaytime(true);
      playtimeTimer = setInterval(() => reportPlaytime(true), 30_000);
    } else {
      reportPlaytime(false);
    }
  }

  async function loadPlayer() {
    input.disabled = true;
    button.disabled = true;
    message.textContent = 'Checking player name…';
    try {
      const player = await request('/api/player/status');
      if (player.banned) {
        // Show only the admin's message. The old form error line lived inside
        // the form, which is hidden here, so the message was never visible.
        title.hidden = true;
        intro.hidden = true;
        note.hidden = true;
        form.hidden = true;
        message.textContent = '';
        const banMessage = typeof player.banMessage === 'string' ? player.banMessage.trim() : '';
        banCopy.textContent = banMessage || 'This browser can no longer use a player name on this site.';
        banCopy.hidden = false;
        return;
      }
      title.hidden = false;
      intro.hidden = false;
      banCopy.hidden = true;
      banCopy.textContent = '';
      form.hidden = false;
      if (player.registered) {
        gate.hidden = true;
        chip.textContent = `Player: ${player.username}`;
        chip.hidden = embedded;
        playerReady = true;
        reportTheme();
        syncPlaytime();
        return;
      }
      if (embedded) return;
      title.textContent = defaultTitle;
      intro.textContent = defaultIntro;
      note.hidden = true;
      note.replaceChildren();
      if (player.reset) {
        title.textContent = 'Pick your player name again';
        note.hidden = false;
        note.textContent = 'We updated the player name rules, so please enter your real name or a nickname.';
      }
      gate.hidden = false;
      input.disabled = false;
      button.disabled = false;
      input.focus();
      message.textContent = '';
    } catch (error) {
      if (embedded) return;
      gate.hidden = false;
      message.textContent = `${error.message} Reload the page to retry.`;
      input.disabled = true;
      button.disabled = true;
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    message.textContent = '';
    input.disabled = true;
    button.disabled = true;
    try {
      const player = await request('/api/player/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: input.value }),
      });
      gate.hidden = true;
      note.hidden = true;
      chip.textContent = `Player: ${player.username}`;
      chip.hidden = false;
      playerReady = true;
      reportTheme();
      syncPlaytime();
    } catch (error) {
      message.textContent = error.message;
    } finally {
      if (!gate.hidden && !form.hidden) {
        input.disabled = false;
        button.disabled = false;
      }
    }
  });

  document.addEventListener('dilldoe-theme-change', event => {
    reportTheme(event.detail?.theme);
  });

  document.addEventListener('visibilitychange', syncPlaytime);
  window.addEventListener('pagehide', () => {
    clearInterval(playtimeTimer);
    reportPlaytime(false);
  });

  loadPlayer();
})();
