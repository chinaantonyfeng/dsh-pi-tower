/**
 * Browser half: two left-sidebar entries (Claude / Codex) and their chat panels.
 *
 * Streams the CLI's events as they arrive: assistant text, tool activity, and a
 * resumable session id. Same shape for both CLIs; the host normalizes them.
 */

window.__ModuleLoader__.load({
  id: '@local/ai-panel',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    // 一套安静的内联线条图标（24 网格、1.6 描边、随文字色）：替代原先混用的 ▤ ✎ ⌕ ☑ ⇗ ✓ ✕ ▾ ▸ ↑ ×。
    // 不依赖任何图标字体或额外的构建步骤；尺寸按调用处传。
    const QUIET_ICON_SHAPES = {
      chevron: [['path', { d: 'M9 6l6 6-6 6' }]],
      chevronDown: [['path', { d: 'M6 9l6 6 6-6' }]],
      check: [['path', { d: 'M5 12.5l4.5 4.5L19 7.5' }]],
      x: [['path', { d: 'M6 6l12 12M18 6L6 18' }]],
      plus: [['path', { d: 'M12 5v14M5 12h14' }]],
      arrowUp: [['path', { d: 'M12 19V5M6 11l6-6 6 6' }]],
      arrowDown: [['path', { d: 'M12 5v14M6 13l6 6 6-6' }]],
      more: [
        ['circle', { cx: 5, cy: 12, r: 1.5, fill: 'currentColor', stroke: 'none' }],
        ['circle', { cx: 12, cy: 12, r: 1.5, fill: 'currentColor', stroke: 'none' }],
        ['circle', { cx: 19, cy: 12, r: 1.5, fill: 'currentColor', stroke: 'none' }],
      ],
      dot: [['circle', { cx: 12, cy: 12, r: 3, fill: 'currentColor', stroke: 'none' }]],
      ring: [['circle', { cx: 12, cy: 12, r: 7 }]],
      doing: [
        ['circle', { cx: 12, cy: 12, r: 7 }],
        ['path', { d: 'M10 8.5l5 3.5-5 3.5z', fill: 'currentColor', stroke: 'none' }],
      ],
      shell: [
        ['path', { d: 'M4 17l6-6-6-6' }],
        ['path', { d: 'M12 19h8' }],
      ],
      file: [
        ['path', { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z' }],
        ['path', { d: 'M14 3v5h5' }],
        ['path', { d: 'M9 13h6M9 17h6' }],
      ],
      pencil: [
        ['path', { d: 'M17 3.5a2.1 2.1 0 0 1 3 3L8 18.5 4 19.5l1-4z' }],
        ['path', { d: 'M14.5 6L18 9.5' }],
      ],
      search: [
        ['circle', { cx: 11, cy: 11, r: 7 }],
        ['path', { d: 'M20 20l-3.5-3.5' }],
      ],
      listChecks: [
        ['path', { d: 'M4 6l2 2 4-4' }],
        ['path', { d: 'M13 6h7' }],
        ['path', { d: 'M4 15l2 2 4-4' }],
        ['path', { d: 'M13 15h7' }],
      ],
      globe: [
        ['circle', { cx: 12, cy: 12, r: 9 }],
        ['path', { d: 'M3 12h18' }],
        ['ellipse', { cx: 12, cy: 12, rx: 4, ry: 9 }],
      ],
      layers: [
        ['path', { d: 'M12 3l9 5-9 5-9-5z' }],
        ['path', { d: 'M3 14l9 5 9-5' }],
      ],
    };

    function QuietIcon({ name, size = 16, open = false, className }) {
      const shapes = QUIET_ICON_SHAPES[name] || QUIET_ICON_SHAPES.dot;
      return h('svg', {
        className: className ? `ap-ico ${className}` : 'ap-ico',
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
        style: open ? { transform: 'rotate(90deg)' } : undefined,
      }, shapes.map(([tag, props], index) => h(tag, { key: index, ...props })));
    }

    /** 金额格式：千分位 + 两位小数；非零但不到一分钱的显示 «< $0.01»，避免一堆 0.0000 难辨。 */
    const formatUsd = (value) => {
      const n = Number(value) || 0;
      const abs = Math.abs(n);
      if (abs > 0 && abs < 0.01) return '< $0.01';
      const text = `$${abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      return n < 0 ? `-${text}` : text;
    };

    /** Token 数：一万以下用 k 一位小数，百万以上用 M 两位小数，其余整数。 */
    const formatTokens = (count) => {
      const n = Math.max(0, Number(count) || 0);
      if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
      if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}k`;
      return String(Math.round(n));
    };
    // 席位图标统一走这里：带一个短版本号，换图后旧 URL 的浏览器 24h 缓存不会挡住新图。
    // 以后替换任何 icons/<cli>.png 都把这个号 +1（Kimi 用用户指定的黑底白 K + 蓝点图标，当前 v3）。
    const ICON_REV = '3';
    const iconUrl = (cli) => `/dsh-ai-panel/icon?cli=${encodeURIComponent(cli)}&v=${ICON_REV}`;

    /**
     * Brand marks, drawn as monochrome line art so they sit next to the host's
     * own icons: Claude's twelve-ray starburst, and Codex as the interlocking
     * three-loop blossom (the official OpenAI mark reduced to 16px strokes).
     */
    function ClaudeMark({ size = 16 }) {
      const rays = [];
      for (let i = 0; i < 12; i += 1) {
        const angle = (i / 12) * Math.PI * 2;
        const long = i % 2 === 0 ? 7 : 5;
        rays.push(h('line', {
          key: i,
          x1: 12 + Math.cos(angle) * 1.6, y1: 12 + Math.sin(angle) * 1.6,
          x2: 12 + Math.cos(angle) * long, y2: 12 + Math.sin(angle) * long,
        }));
      }
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true,
        style: { display: 'block', pointerEvents: 'none' },
      }, h('g', { stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' }, rays));
    }

    function CodexMark({ size = 16 }) {
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true,
        style: { display: 'block', pointerEvents: 'none' },
      },
      h('g', {
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round',
      },
      [0, 60, 120].map((angle) => h('rect', {
        key: angle,
        x: 6.1, y: 9.1, width: 11.8, height: 5.8, rx: 2.9,
        transform: `rotate(${angle} 12 12)`,
      }))));
    }

    /**
     * Pi TOWER's fixed brand mark (brand/pi-tower-logo-80.png, 2026-12-28):
     * a silver-blue terminal window with a warm orange prompt and mint cursor
     * on a deep navy tile. Embedded as a data URI so every seat shows the same
     * official mark with no extra request and no dependency on icon.svg.
     */
    const PI_TOWER_LOGO_SRC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFAAAABQCAYAAACOEfKtAAAgKUlEQVR42q19a7BlxXXet7p7n3Pua2buzDAMA+L9hgEKhJAE0ghRyLLRY2Q0VjkiUTmxYpyS/MOpuBwnCqEiO4mVpKLESilKJXqUE4GILUuAhIRlBSLACA/jETCI92uGed73ufc8dvda+bF7793de98JFedSl7n3PPrsvXo9v/WtvoS3/kXYtUvjoYds+OCll+7pHO2OtiI3G8RYJawVyArQ8a8Y1wsQCQCICBXPj0E5if8R6ITPAUS5iAiV7wu/qtcJE8gKEUnxWPnViT47/HwAyITWIGvHj/7swdXoRbt2GTz0kAMgb00ob+Vrzx6Ne+5x5a+br9z9Dsu4GaB3AnIREW0FaBIiSoo1/Z1QcB0EgVSPUCEFQJGUj0OKOywvSoIVSARCVLwHAJWvIpBUHyL147WgAaLoSkAiAMYQzAHqJSF6zJB8f2H/zseAO7ntnv9fBUjAHQTcyadecfPUQKY/BaK/R6CroU1xM8LVTUG8+IgAScUHSLCpVImHElFV4gwEWYqIYsUgAlUbQ/51hcBKUdarxSpVfQJpiFIAW4jwUxD812yw9tX5Fx9YBu5QwJ1yMm08iQDvUOVubNi5+1eJ9OdIm0vADBErEHIAE0BEAEl1QSCUtkQUaUCtJ5UKRo+DQlFSvSmVUGKRV5/YuEEqTEBKvW+5ayn0GlJ8AgialCYoDTj7MhPuWNn/J3+cyuKtCdCr7+w1ezZy7r4kynwSYJBzlgAlBFXtYal1ic4Ud0uBbpC3nORTJTB6Kl9ZG7I0LlS8PCl1isEGUKK/oeb7F6HelPppYQiYtDaiNODyb4nt/+bygR/Or2fStJ7wNu685VymzreV7lwBO3aFDyaV3pT4Cy99j4j4m5PglslfemzQtaPz7600I/RnEht96CYKZQ+M1f9can7iT5E4jNA3JzfFIAh0R7Mb/xwYfnTlZ99/vk2I1Ga2Gy7bfZ5o9RdKmTPh8hygDBQ440iRktCQCrTSiFCggTYERivhGqWPI/GSjYUkqTuM9qIUbH2H3mCDz5f4SdRaWX2xWNHGCLtDgL1p5anvPpeaM6UBY+POFzYyDR4hZS4hZy0RGUHqwALvk5oRao+I6LooNsE6isYRV9ivQbEmSuoji8+rfO26phUKSmr/2HTI/rr9BpYuUmChjRFxL4oy7+7/9T0n/BsYAFRgugq4k1kGX1W6cwlZawExUjpxQRVZa92S2slXNxO/HixN7WvxhVSuFRmd+BxFot2IhBeuLOXjUv8n3s34tZkkeG2LDkXXRiAiA5dbpbLzyY3/GIBgz57qTTr0ezOX775NZd1/DDu2RGSSLDRYt9jFUtG8dbebBsUOnQLNLd5TBxcJTb5eMNBqqj8PdUgWULy5lUJRu1qGFlDGryp0UdOzESmwy5XpXtg75YLDox//6V9hzx6NAwcq54LN7/jkTL62dkBpvYOYBVRrZ63RAiiK4htJmuFJ2wUAYJCU5kNx0isSW1LD5JLMUGJfJeH/kjWkkQHWaX69z8H64ToSJEEiDKUA4ROE/OKlp+5fLEx41y4NQNza6q+T6ZwOZgfU0VaCixBVCysM/1JGRSKAVKWl8WZSUUkQIFSnECLwj1MVXcPHWfnnoeqIGawtgS+tlJ0ocddUf4dZpjdnKrW9jDQKcdoDAIoURFhlvW1C2W8AEOzapYsVr/n7ZsP4+NOkzAXEVsI8r05DJPBVSfUQ2BOBI1cmlSkRQJxEZiQVCIJHC82rIqrEgpKGYvmrJAKkTpkkTNAlzgokSuT95qL2kaUYAvtiIkPM9qWVzuuXYu9eqwDIzPDotaSyC8FWhEgVF43KKcMntxSovxSi8v6HqkBS1/OF0JSEEc7Lu7F2WdSWa0VxxL9VkgTc+06py7zSF0JiwxXxMVOC+jg0sbSekeJa6uBTXYcCW1HanD87PPtaAKK8j7wJSiNUkapq8JEpdNRhQKDUQxMKDyBhNuNvSKhy4BT5OqqESlInzZEwA90ULq+PykhZ3TRJkmz6xyhQ2RLIaFwfFdbSDFAU+jNWSoMVfwAAjHcR15fepa1spsRh13hIG25SPKOUBpEEyiSBIvoo7tcWruNvnNqU+Sx739qEBcTXllIGIghUVTfXQc4x18l0VTo2a/DKfUQJe3hdQiwMAO8CADr//M92j00cfJaUOQfCDCm0MjUXgOvyKUhCoyxKEZRSGI8tVgdDiHNQREndGsBRVNf1pQesq0Dv7Cl4rq0+pjIdLYJB6Te9N4azDkoRJiZ66HQ7YMdVlSJpLRCU5YlyhuUpg7QC25dOd+ZSs7jx4GYZ02wd/QOfJamGURIA6mhqtMJ4nKPfX8EZO7biA++9CldefiFOP20bjNYtIEJ946lwQxdVgw2BeyMJHy60TwQsEmmvdYxDh4/jwHMvY9/PnsMbh+cwOTWJbsfAMcf34aslCdPOxLKECOT9EBNmjwObaesVuy8cQ+0nqB6Ei22MHGq9NZKGdq8b2misLK9i2+YZ/Oav7catv/g+nHrKFjAI1nL1PvY3KRAw+5sOEk1mqYQqInD+X2EBSxHdHXP1s0i9TinA4vVcBQCtFbRR6K/08fBj+/D1u76Hw8cXsWHDFKx1UEH9HqU9ghZkyUcCIoLIyDCuotmdH93J0E8KkaFGEpzsANBAfLVRmJ9fxI3vugJf/P3fxpmnn4a5+RWsDUcQEShSIEJ9cxCwAMKFFjH5tIf945XA6m8pngAzw4XCK3/mWHjVzyKwzoEdIzMG207ZhHw8wr/64tfxo0f+GrObNoKtjcsXX/7VBUCABnnTJ0UQYUdsr9a9bRduB6nbyacvqU8IS7Eqj/JmnhmD+YUl3PqL1+Nr/+Fz0KaDY3OLAIBer4vMaDA7MDNE2N9gAJKCa7tkCYJJnTpFqQQARQRF8N/FDSpfHWkqAohWBK0UMq3Q7WTQSiG3FnPzy7BO8PGPvB+LC0vY+7PnMDU16QGMMppQBG9S6XslKPOK+xcFfNkQKakqAUlKstCak/pfa4WllVXccO1l+NK//h2s9McYjkeY7PVg8zGefHI/Hn1iP1589RCGw5HH6EqcLvZVIIC5DgRNrLROsguNJu/vSqGXhYaKEOdMK5z5ttNw+WUX4rQd2yHIMByP8ewLb+AffuY2nJhbxMNPPIMN05Nw7KLkm6otrAUgKDavcuFiqDBhMk8CZMIkpQ04LsskBQILoIlx/3//As44bTuWV1bR7XUxNzeHr3z1W/j2Az/B/PJaEzJCE+pqhlQ00xpBE4RNfXVQxhVOtfBtW2ZncMvN78YHP/BeEGmMxjm63Q42TXXxd37r8xiOHTRRA9WWqiKpo3vxgAJYrIK92oCUtPVMJEg3JPqt0L6F+UV89u/uxkUXnIODB4+hN9HF4tIiPv+F/4x7f/gYupNTmJqerPK+tNiP9ooSWFSS/DkFTsNcMUh5hGLYvqyb+8Mc37jrASwsreCTn/gItNZYWu7jlC0b8YkP34g/+tp3sGV2I6yzQU9MyrKiBd/0EiElRQ83gBwaGEDpOIPHrXWYnuzil3/pfVheXoM2GkoR/sdd38W9P3gEUxtnkGkNcQLHhfNndnDCxe+Oi8fE/8sMxwzHDs5xHaGZi7yN69dx8Di74n3Mrl7XMZwr/W7xWq00pjbM4N4HHsFPHnkcnUwjMxpvHpnDTe+9Fls2TsP6nDXaGGoqFUkYX5gUxAQlBVHQ8IsEX75IAVgbDHH5RWfh/HPehn5/DVknw2uvH8Sffu9hmF6hdRyCqiGALUmXrMIEQwVt1jpUN/IqYIES6Itau2ZFZCYRmE4H9//gJ1jtr0IphdX+GmZmpnHJBW/D2nBUC7DVOpra7xHpcRPVDWGPAAIqk81xbnHx+Weh0+kgdxZGKTz19PM4eHQe3W5W9yMgIGJosjDKIVMORjloxVAlClvCXw2EpnZsUomP4no27bqkKLNI1eZgZnQ7GQ4dm8frbxxGZgycY+S5w3lnnwGb2zr/k8AnUwDiSrO0VYUPDF2xrNOwowrHgzC2b9tS5HKuiIRvvHkU1nJRh3p/p5UgUw4dLehpoKsFPS3oaIbRhWAJrsryJfQVQU5KofwimJQiSC16HVFDfUgp5FZw7MQClI/kY2uxbevmGMqnwBKkbg+0KZqp7F1RlG9RGBCrXVa+jU7odjpFlGOBZYdxntdmRwAphlaMjgK6GugYQBPBOcHYAbkAuQOsOFgWcIkZVnlYGRik2OegxpNI3ZobHbZGpSWbEGHfLyn8pVKqgWBI4r7QqI+LIGKQ0B9KFZU0P6CYZiFF4gYLhqPCz5Sao8iBiGEImDTAdAawzaEh0EaDehr9EWOgFMbOC9yVtSwlXbLUtSAATpvZUJntl8AohR07T0UpTbCsWEqkJmosNqv+ckvLHqOArBgIF0YjEoMJjZ4r1XBQ+cEEsCIf7qXOo4RhwOgpwpQWTCmHPTftwDlnbsSPHz+EJ55fxNaJDvpjh5WcAFsW/6pQaqKAQdDi0CWJjFEZFrSFAuFVjaiAAFBGdwn5PVFqFLtDH8CqwoTElJ23GicnSa+V4lakJGwKKx7pKnoWDIEigSGFCQOwHeMzu8/GbbdeBOQOH7l2C7527wu4+6E3kXU76BpgYQis5cAIAltGakICyibwEuL+dNFN9Z2wmL3R6GUrRWCW6jvkRqWbRXHXIWwSknBp/IRwiapb0GhWS9xpE+eK/C2BkahEiUGY7inceOVW2OUBhvN9KDvGr//yufjnt52DHZMOPTicMkGY6QATWpAZgVEOqvJ/QXUhLRyrwJQpTNRbWEgVoYkIwlzlqE0FjzHLGmmWBplBJS0tihgtaXcLQYQTgStbDSV8lFQURIK1XLDv+aMwnSG0G0JGa8gXFnH9zhl84dNn47ozDciOsbknmM4EXQUYAyhiqNLXNaoVtDAgArIQxTlkGme00nVCzoyYqFJrsAQqFbElJMoDO0URFOpv2F4MKy+qI2AJZDIzGBzzhfxyYycgZfBvv3MID/74dWTZEOTWoPIB8sUVnLFR8Ad/+1Tcdl0PXcmxocOYyRw6AAwVOSQFXbJmk5zWoflQWtYHj4mHo0oIrPZOnNLtgnRJGjQ5KfNAG0quzcM0SrsylxBfctWNnTrxtQKMHJAzoZ8b/Iv/eRz/5btvgt0QmobQdgTXX0Nmh/gHt2zC526ZwiZjMaEFE5qhFaAVN51gWJL4Zj/FeplyMJP8TaCoAG/LMrHKIyPwomXHAp4nEQGGydRc5rKFRa18zGYrsAQ8kUBUBPZoTc7AmgU6Cpie1Lj7p2t4/dgQv3HjJHZsVCBX5GL5QHDTVRnsSOP37rfomg4GTpCHcHuiaRHc39IjLvUhxDBKyggR1fVyEEQqbxHQ41oEEfFrFYTrZgeo/UKkro0bJGYnEMdRk6hAkgjCBHaC3AlGVjDdIzz2co5/c+8i1vpDgHOIy6FcDrvYx3WnW2zqFUhzKSwlSQEnNchKaXUQ9Qzr1iUl7SyUiHiAZFd+v6Qtt+xJ2UWsJG19Ih0yOWPOXhC/E25d0Z8SCDuwCJQ2Ue5f6olSKEo6TVhcZVy9nfFbN3YwoXLIuECk2TI6Uzn2vS5YGGVBs6jpyiQkQ6zLUJaKP42wz4yaPkJA1H8BBZhnUDtUhNGgMqv9Mpd5YJiOSjsTmGICkACwzLDeGStVAANSZ5wwGugoRlcJRiPBJy4X3H4DYSIbw44Zwg4aDp2M8b/2a/zhTzpwRBhZguOIdFCzYaXFuYk0cMOqXij5LxErzOeB4qIoXHovqsjrieZSjP6KYSoA1WqCIGAfUxyN6kZ/zYxyFZbnqr5pscEMQ4KO8iACMX77nWN8/EoLa4HRWAHC6Koxxhb4b4/18M0DHQxEY8wKQ1ZwRcYLUhrEhXpQSUwKNS/4tcQPpKSaJPTgMI9kKbBFV6ZgAclEWhkXgTmo2hRMHZ3CvCmh00alTN0UYmZYZ+Ecg6qCvEhpFBG6usj0P3PNEB+/cg2Dftk4Z/Q6Fq8dN/h3j2/AE8c6gCKs5AZ9S3CiMRpZjK0DxEH5dCOAK0vmTZVShQpJRKBM12ZHaCTfUnX7Qr5ZSDem9Wn44oWQezQm5jygMczSiEoesioRZGGBVipKI7XvnWzIgPfsWINdHsPmBh1t0TUOP3p2Al/ctwHHxoXwFocKq5YwZoWV/hCbTt+KyY0zFRkA4pN2qdnURY+Zff1c94addRi/sVyYcaZ9YKhRHkkDRwvTldKYKk0mRk5REEk6NDEfpIaTAjdQRjDmuGpRpdcgQd8CPz2ocOtlA8w4YJQb/NGTm3D3C9NwSiEXYGVAWLMaOQjLS2u44VduwK/+s0+BJ4tJFCsOVhhDl2PkHIacY+gs+vkIA2cxkBxDl2NgLdbyHMuwWN77Bub/4FHQoCCFSthzo3BGKIZ0YsJR4AljZwwICSnDpkhjiJByRKnZ8Ar3Snwh7jwMFRGQhOCYMbTAZEb4wt4ZHO0zTp1y+MGrM/iruQlkBljNFVatxtARcgbynDGxaRof/Z1bYTb0sGYHYAC5BxlyAsYkGAMYg5GTYIwikOUAcgCWgDx3wPvOQvbEQeR3vQTa2IO4mMfIJduB4sJZoimodZjrla6NUXblxDuniHNYYmkl1Y0CJqoEKYBAkHW7foMUHBScMEasQJYB08F/fGYrCAKjCEoJFsYGA6cwsgTLgPPYtOLi5hRUBc6GaIogaV9SnRwTEUipwh8TQfKiOKs7E8XzhZV6diO1lIOUBhFpASeEMleiMdLSPUHMbk9ruuX+qm/CMHKXY9spW5AZU+2BI4WxAEOnsWo1mBSYNNZYY26coZ9rDHLAssCC4ERBaY2VxQHu+f27sTq/VGCOznlWQxFQSBhgB+FioFL5hFp5yicJQxmCe/Al5D96HWq6UwQLT6MzRmF2dgZ5bisl6a+uBWh6y/hGmDxXIYJ8GhNRpVoS0pDY6E3XKIWXXjsI5gLdXVsb4bxzzsBpp27G0eOLyDoZbIk+wMEJMLIGhIJMxEJwAjhRhWB9V45ZMDE9gcf+7EkcePwlTM9Ogx0HIEit8VWSTTVhScrS0gnyN/sFRmkKRVAgWGtx6pZN2Lp5Iw69OQ8FQreT4eChI9BKJRzGWAZtU2pVT6SlAdqOA3k2Va/XxVPPvoK5hSUYYzAeWWzauAEf/oX34EtfvguTp56C0TiHlbLakyJ1EqqYtgIF9vxpFc6CsGBqegKD+QH6R1fKgi4YR2jymsNeCPlCnzoGPssBCZAZhf7SCt7/sRuR54zx2EJrDWbG86+8iW4389hgOZtC1dRTCuLWrAVDvq0pLehDXOKFYEK3k+HI8Xns3X8AG6Ynwcw4cWIBH9/9C7juuiuxcGwOHWOgtYYoDUcGFgZWabDScKQhpCrmVoXfUcEaYhGYTKE72UF3soNsMkNnKkN3MkNnIoPpGXQmDLJJAzOR+e/ydwPV0yDlN4cIRmssLCxh5xXn4/rrrsLhI3MABFs2z+CFl9/AoaNz6HWyqtJJRyPaeBuFbJXoie07t0Hkdiilw1kaUMo1CZJUnwYcOnwMH/rA9VgbjAr8L8/xwZvejSPH5nDg2RcxHucVw6pgDDDYMsRxzCJwIevA+ejOsNb/zNxgHVSlmCuiKft81FXrFNS28SjHcJTjHW+/FL9220dw7PgSmIs+8blnn4av3vV9LCz1kRkdzNfFPo/SQe7iOQaprxRpjA9FVT88mbasp1F9N4sFU5M9PPPcq7jnO3+OT/7KLXjx1UNgYSw7xu/9o0/j5ve/E3/x8BN4+bVDGI3yWpdZqpqLQs1OcanSKFRQlgkaI9QSIgxJVd/JDHbs2IZrrroEF51/Fo4fX4S1jMFwjIsvfBsefmwfnn7+VWzaMA3nXDDgSDEHJkKj4+49zV7xscsFtA9UsrOopYEs7aPNRBisDfD53/003vH2nXjt4FFopcAsmJ2dQbfXxWg4hnUcDEC2kCJL51/xWQqckAPmaqF9Fo5dQSdkr7l+PXYMRj32IFK0ULNMYzAYY3l5FQBhPM5x3rk7cOTIMfzhf7obvV63pW6W5rAiJQ1jAovQ270AsQ+kTGOqtg1GTwTomOFyi9/97N/CDe+6GseOL2I4GldFekkyrzjMZbnluKpHy6jKwpXmsdTkoBIeFOHKRIVrbqCPPWAvXAS86cLki/U7XYNzztqOF55/BV/62negjCmir3BNHBV5i0dNCAvo7Xpi+wWnQNTtIFIJozfZhWZUFgDKJ65//tATWFpaxuWXnIstszNQSntg1bcPfdHPJUzlAQIu2wNS/8sihW9jKV6PundRCA4eCUclzBBd5mCoJssyTE9PYvups5icyPDAg4/iG/f8EJ1eF1o1B7PbQiihCUb4+P4Vmr3yw5cxm32kVFY1OBI2QJPGRxFzVPkMf8kTzd973WW4cudF2LH9FPR6vYo6UfdQas9QMutL8y1zTcdcISVSaiYQmH/JlXZewxP6BgTsHEbjIZZX1vDMc6/g0Z8+jfmlNczMTNXNdKJ10JaY3yKURlcRESlMmAX76vFWaXXoMV4UQMZBd0xrjXGeY3V1AKMJG2YmsWFqEtroqH1BiuI+S+CwKRqnCFOKgCNTUUwkbjVSPLaQ5zn6/TX0h2M4BiYmuuiYYsThpK6pjTNCAUYgtQmbtFUjCZ2jOU2TjpbWTzrnYJTC7MZpMICRdTgyv+RNU+px/MaRElh3CqBkg8XxjaKxVkk0JjhIBlorTE5O+mUK39vKomt04KWJQoeUN/+Zpn3GVxJOYHvK0J5mUrXDmggmy9rmnZsbTzGrKvA1gOjWkxbWce7REqG/bVBPpe36A1pdOgcdjYcRACVG2CoiHbM2yl1tbcZLoqHNi6Dgo4u+KwUzvC0ZPtXnFFRJBAHE0urWOdlcSdMuSgar2/zaSbYhHvBNQooE10uVBrbcPLV0viozTMy+hbnZhvLIesx8SU8zau9J13PCEpEN2o4miBvivC6ZvfXx9c4J8OVmcMwMGdJwwsREpCvyG5oBo+TkpXSvdpqFNJ1vdIRT23sScF3C5jkhVjdJSq0WqiXFZ2etKyKKq1cJeiKUHtlD0RpOgXOFvLcioGEbjSRymrRe1KJ68WDGtgA3S7CzhXdNdNLDqKKITahSFYooBEhvqiS5Jq3NurdTqwdVvWNKrIdKkCOkKFFMMxBgCNdZUr2JwQkQFsspHyKKLSEoc4gaZXJ8xEu4fMv5LQRBdDxC6FNL6llAJUuJWZVupHuagL2EmPEf0d7Cz6NwIDU60yWgQ8bRWSoWmCz0eqtz6vDe+9ZI5DmQrttfKQluvaCbTgo1cqngXJlgc9KA5XvS61c94Tz2OgzaSkbSaqPBMQNxq5ckPUsp7kBSQkwiESaloEAvH95731pJ6HzCH04ojTHXtuBAcVrU9LvUpJhRzXSlkFNGaMyEpCNehHaWagNIlzYaa3rk3nqLxbtFaAuvgAgJiIRIHqsIlkrRg8KuIBsRtTCh5CRjbtRsHzTgRGonzFEbu4+aE+QtQSeaZJBkZT+QSIklSePwnfZT56hR/fpBoMKfK2FLDP5hKUCaXV17FM6+AmUIUuAj8aAN0kGmcGSxlkdySlEx+0HJqJy0EKpK3g01ul/SMohYj+VTg5gbk0IlFjStowDU0kCi2MQ83ZihDQnbF5fMwUeK4zV27dIvvvjACMJfgdL+cBdqOOTGeQdt0Tm8EVKthFJZhyiJdcYd25Lk5Crq3kWwpiRV9LrRhtrSKgnPhApOyiQmbQigr2Pv3rw+eAfAzMW7N+uMniVttkAcytOLTu4vWiDCVr5jOK9RE3lCDrlEM7USneyRDHA0ThVqnFGZMibXSYylUX3TunksCCykAOYTdjC6rP/8fXOlCQv27FErP/+zOYL8E1KZAshFx2+2HCpGkgwOSngCR7MakVD1hGpCZphvJe6CkjWoASkhXncdVE9A68QLao5RRPKrkSERcqQyJYx/2n/+vhPFaXdhsehPcNu082P3q6z3S2JHthrCpvQIkCbqFZ2z0jLPIekGUMh+kOhG0vNm2wuskqUQMMjKsweTkX2R+OIphdLSkxqREqnEkukaceMfLO7/kw+GJ1lSPLkJOe2aD20Z5J2/JJ2dB2ctCCad4qTGKHuNVEgLoh2ySiXC7iQllTaPP27BRdb9EmktEWN+QHogrjQAjeQgN0s6M8z2JZd13tnf+8259gMYAQbuoMN77zuhefwhYXuEtDEQ2Ggul1LCvyfrUEgMDmcuKMnxWlqlSYBp4CWtVAsk0FIQbqMx3WRys+LzJGhQiycgkCWTGRE+rmj80f7eb54ojoUGIx60Kb/uZOzZo+eevu/nKs9vEnYvk+kYCNkCS4jndiuaBQICdlg7EuKmfEuymgIAKWBRlZagVvJ7NOrQ6gYpHvaNBCVx8K6drAhgkXUMwK8Sj29a2H/vM9izR6fHIeuGGRw4INizRw8e+vaxmS1nf4uhLiHTudh/hi0rdApNOUyWGzUpxW7mJMTPmOBDDYTnZKgTUZzY17hpeLpvOvBECUArDIETRVrprgLbH6nB6MPzB7770ls/BhnNg7hnr9h9O8h8jkxnB5yFsOViRlOo6OYJItya0sgcEzCpBQRvpBQUT+9FKQupgEWbjAijic6kXG9CBLEzSAlBFLRWpAzE5ccg7l/O7//2v/cRVgPtx8K/haPgi08+7ZoPbR3Zzu0C+pRS2flQCmBX9ymTYajmqePSMhAdW5kQJbC9tCbX1HbZSU+XEuwcIdJdcsJJAUoXDFZhQNwrBHxDjQZfPn7ge0fWP6vlb/DHCM46a1dvMLvtPUy4mYXfLYJzIbyJQN2SRkUn0Yb4VN5WzxYn3WmvP6r2UqBUGuenhgddBIm5CDASogUl8goIjyuhB7oT6n8f/Mt7Bv8//xjB//XPYZy585bZgVFbxJoNSqQLAGKEkMd/fqLocgOwJBAhMf7PXJD/XYTIkogpj8jkQDpKyHrgyfgRqOKsh5NfcMuf0YAlURoud255Cu7Y60/dv4C/wZ/D+D9/j3PgZWURVgAAAABJRU5ErkJggg==';
    function PiTowerMark({ size = 20 }) {
      return h('img', {
        className: 'ap-brandmark-logo',
        src: PI_TOWER_LOGO_SRC,
        width: size, height: size,
        alt: '', 'aria-hidden': true, draggable: false,
        style: { display: 'block', pointerEvents: 'none', flex: '0 0 auto' },
      });
    }
    /**
     * Line-art stand-ins. They are only a safety net now: the sidebar shows each
     * agent's real logo (see Icon below), and these appear only when that file
     * cannot be loaded — a missing icon file must never leave a broken image.
     */
    function DrawnMark({ cli }) {
      if (cli === 'hermes') {
        // Hermes: a small winged mark, drawn as line art like the other two.
        return h('svg', {
          viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true,
          style: { display: 'block', pointerEvents: 'none' },
        },
        h('g', { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('path', { d: 'M12 19V8M12 8c-2.6 0-4.6-1.6-5.4-3.4 2.2-.3 4 .5 5.4 3.4Zm0 0c2.6 0 4.6-1.6 5.4-3.4-2.2-.3-4 .5-5.4 3.4Z' }),
          h('path', { d: 'M8.5 19h7' })));
      }
      if (cli === 'pi') {
        // Pi: the letter itself, drawn with strokes.
        return h('svg', {
          viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true,
          style: { display: 'block', pointerEvents: 'none' },
        },
        h('g', { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' },
          h('path', { d: 'M5 8h14M8.5 8v9M15.5 8v9' })));
      }
      if (cli === 'opencode') {
        // OpenCode: the terminal-prompt glyph (▌▌ caret over a chevron).
        return h('svg', {
          viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true,
          style: { display: 'block', pointerEvents: 'none' },
        },
        h('g', { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('path', { d: 'M4 6h4M4 10h4M4 14h4M4 18h4' }),
          h('path', { d: 'M11 8l5 4-5 4' }),
          h('path', { d: 'M18 8v8' })));
      }
      if (cli === 'openclaw') {
        // OpenClaw: a simple pincer mark.
        return h('svg', {
          viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true,
          style: { display: 'block', pointerEvents: 'none' },
        },
        h('g', { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('path', { d: 'M7 6c3 1 4.5 3 5 5M17 6c-3 1-4.5 3-5 5M12 11v7M8.5 18h7' })));
      }
      if (cli === 'mcode') {
        // No drawn stand-in for MiniMax Code: a neutral letter mark, so a failed
        // load can never show another vendor's logo in its place.
        return h('svg', {
          viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true,
          style: { display: 'block', pointerEvents: 'none' },
        },
        h('g', { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('rect', { x: 3.5, y: 3.5, width: 17, height: 17, rx: 5 }),
          h('path', { d: 'M8 16V8l4 5 4-5v8' })));
      }
      if (cli === 'kimi') {
        // Kimi Code: a neutral K letter mark (only shown if icons/kimi.png fails to load).
        return h('svg', {
          viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true,
          style: { display: 'block', pointerEvents: 'none' },
        },
        h('g', { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('path', { d: 'M7 5v14' }),
          h('path', { d: 'M17 5l-7.5 7 7.5 7' }),
          h('circle', { cx: 17.2, cy: 5, r: 0.9, fill: 'currentColor', stroke: 'none' })));
      }
      return cli === 'claude' ? h(ClaudeMark) : h(CodexMark);
    }

    /**
     * Sidebar icon: the agent's own logo, the same file the panel header and the
     * "谁在飞" float already show, so the outside of the panel and the inside
     * always agree. Served by the host icon route from icons/<cli>.png.
     */
    function Icon({ cli }) {
      const [failed, setFailed] = React.useState(false);
      if (failed) return h(DrawnMark, { cli });
      return h('img', {
        src: iconUrl(cli),
        alt: '',
        width: 16,
        height: 16,
        'aria-hidden': true,
        draggable: false,
        onError: () => setFailed(true),
        style: { display: 'block', width: 16, height: 16, pointerEvents: 'none', objectFit: 'contain' },
      });
    }

    const label = (cli) => (cli === 'claude' ? 'Claude Code'
      : cli === 'hermes' ? 'Hermes'
        : cli === 'pi' ? 'Pi'
          : cli === 'openclaw' ? 'OpenClaw'
            : cli === 'opencode' ? 'OpenCode'
              : cli === 'mcode' ? 'MiniMax Code'
                : cli === 'kimi' ? 'Kimi Code'
                : 'Codex');

    /* ── 入门向导（D7）：让第一次打开的人不用先学概念就能用起来 ──────────────
       全部是「点一下就有东西」的东西：一句话说明它擅长什么、三个点一下就填进
       输入框的示例、以及把英文报错翻成人话。 */

    /** 每家一句话「它擅长什么」+ 三个点一下就能发的示例（不预设工作目录）。 */
    const BRIEF = {
      claude: {
        good: '擅长读整个项目、边改边验证；要动文件时会先问你',
        examples: [
          '读一下当前项目，用三句话告诉我它是干什么的',
          '我这里有个报错，先帮我找出原因，别改文件',
          '把这个函数改成异步的，行为保持不变',
        ],
      },
      codex: {
        good: '擅长动手改代码、跑命令验证；默认只读，放行后才会改',
        examples: [
          '给这个项目加一个 .gitignore，按我的语言习惯来',
          '把这个脚本改成支持传入参数，并给我一个例子',
          '检查一下这个文件有没有明显的 bug',
        ],
      },
      pi: {
        good: '轻快、便宜，适合小改动和问一句话就能答的问题',
        examples: [
          '用一句话解释这段代码在做什么',
          '帮我把这个正则写出来：匹配邮箱',
          '这段话帮我改得更通顺一点',
        ],
      },
      opencode: {
        good: '擅长多文件改动与跑测试；动文件前会问你',
        examples: [
          '帮我看看这个项目怎么启动，把步骤列出来',
          '把这个功能补完，改完跑一下测试',
          '找出这个项目里所有 TODO，列个清单',
        ],
      },
      hermes: {
        good: '擅长长文整理与资料汇总；危险命令会被拦下',
        examples: [
          '把下面这段话整理成三条要点',
          '帮我写一封说明这个改动的邮件',
          '这段文字里有哪些前后矛盾的地方',
        ],
      },
      openclaw: {
        good: '按它自己的审批策略来做事；适合已经配好策略的场景',
        examples: [
          '先告诉我你打算怎么做，我确认了再动手',
          '把这件事拆成三步，只做第一步',
          '用最省事的方式完成这件事',
        ],
      },
      mcode: {
        good: 'MiniMax 自家的编程 agent；默认用它的默认模型，会话可以接着聊',
        examples: [
          '读一下当前项目，用三句话告诉我它是干什么的',
          '这个报错先帮我找原因，别改文件',
          '把这个函数改成异步的，行为保持不变',
        ],
      },
      kimi: {
        good: 'Kimi 的编程 agent，擅长长上下文与多步工具调用；模型走它自己 config.toml 里配置的别名',
        examples: [
          '读一下当前项目，用三句话告诉我它是干什么的',
          '这个报错先帮我找原因，别改文件',
          '把这个函数改成异步的，行为保持不变',
        ],
      },
    };

    /** 模型名旁边的人话备注（只给认识的模型，不认识就留空）。 */
    const modelHint = (name) => {
      const id = String(name || '');
      if (/M4/i.test(id)) return '最新，推理强';
      if (/M3\.1/i.test(id)) return '快';
      if (/deepseek/i.test(id)) return '快、便宜，日常首选';
      return '';
    };

    /**
     * 报错词典：把原始报错翻成「发生了什么 + 你该做什么」。
     * 认不出来就原样返回，绝不编造。
     */
    function humanError(raw) {
      const text = String(raw ?? '').trim();
      if (!text) return null;
      const table = [
        [/max_output_tokens|incomplete response returned|maximum context length|context_length_exceeded|too many output tokens/i,
          '回答撞到输出上限，被截断了',
          '已完成的工作和文件通常不受影响。先新开对话或重发一次；若任务较长，可以拆成几步，或把思考档位降一档再试。'],
        [/context window|prompt is too long|too many tokens|上下文超过/i,
          '这条对话的上下文太长了',
          '新开一个对话，或从较早的正常回复处分叉，把当前进度带到新线程继续。'],
        // 连接被掐断时浏览器只给一句 `network error` / `terminated`，看不出
        // 发生了什么：这几乎都是「页面刷新 / 插件重载 / 网络中断」把 SSE 断了，
        // 而不是 CLI 报错（CLI 那边的报错会带 4xx/5xx 或 exit 码）。
        [/network error|TypeError: terminated|failed to fetch|ERR_NETWORK/i,
          '与面板的连接断了', '页面刷新、插件重载或网络中断都会这样；这一轮可能已经被中断，重发一次即可。'],
        // codex 的只读沙箱会直接拒绝「创建进程」，它自己会说成
        // 「the approval layer is failing」—— 用户看不出这是权限设置。
        [/blocked by policy|rejected by the sandbox|approval layer|approval_policy/i,
          '权限是「只读」，它没能执行命令', '把下方「权限」改成「完全放行」再发一次（只读模式下 codex 连 echo 都跑不了）。'],
        [/401|authentication_error|invalid[\s_]?api[\s_]?key|login fail|unauthorized/i,
          '密钥没读到或不对', '点右上角「体检」看这一格；或检查环境变量里的密钥是否填对。'],
        [/402|insufficient balance|quota exceeded|余额|额度/i,
          '账号额度不够了', '去对应平台充值，或在下方模型下拉里换一家。'],
        [/429|rate.?limit|too many requests/i,
          '发得太快，被限流了', '等一两分钟再发一次就行。'],
        [/invalid_request_error|HTTP 400|\b400\b/i,
          '请求被对方拒绝了（参数不合它的要求）', '先在下方模型下拉里换一个模型再试；原始报错在下面。'],
        [/model.*not.*found|404/i,
          '对方没有这个模型名', '在下方模型下拉里换一个模型。'],
        [/cwd-missing|working directory|ENOENT.*(cwd|dir)|no such file or directory.*cwd/i,
          '它的工作目录不存在', '在配置里把这个 agent 的工作目录改成真实存在的文件夹。'],
        [/ENOENT|not recognized|不是内部或外部命令|command not found|spawn .* EACCES/i,
          '这个 agent 没装好，或路径不对', '点右上角「体检」，它会告诉你缺了哪一个。'],
        [/ETIMEDOUT|timeout|deadline exceeded|ECONNREFUSED|ENOTFOUND|socket hang up|fetch failed/i,
          '网络没通或对方没响应', '检查代理是否开着，然后重发一次。'],
        [/already has an active writer/i,
          '上一轮进程还占着这个会话', '已经自动切成新会话，本面板的历史都在，重发一次就行。'],
        [/exit(ed)?( with)? code \d+|\bexit \d+\b/i,
          '它中途退出了（多半是被中断或环境问题）', '重发一次；还不行就点右上角「终端」看原始输出。'],
      ];
      for (const [pattern, title, fix] of table) {
        if (pattern.test(text)) return { title, fix, raw: text };
      }
      return { title: '出了点问题', fix: '', raw: text };
    }

    /** 报错气泡：人话结论 + 你该做什么，原始报错折叠在下面。 */
    function ErrBlock({ raw }) {
      const info = humanError(raw);
      if (!info) return null;
      return h('div', { className: 'ap-err' },
        h('div', { className: 'ap-err-title' }, info.title),
        info.fix ? h('div', { className: 'ap-err-fix' }, info.fix) : null,
        h('details', { className: 'ap-err-raw' },
          h('summary', null, '原始报错'),
          h('pre', null, info.raw)));
    }

    /**
     * ★ 2026-12-27: 七席统一输出保护卡。异常正文不会作为普通回答铺开；
     * 用户看到的是“系统识别并拦住了异常输出”，而不是像面板排版坏了。
     * 内容由服务端 output-guard 事件或 restore 时的本地判定生成。
     */
    function ReplyGuardBlock({ issue }) {
      if (!issue || typeof issue !== 'object') return null;
      return h('div', { className: 'ap-guard', role: 'status' },
        h('div', { className: 'ap-guard-title' }, String(issue.title || '模型输出异常，已隐藏异常正文')),
        issue.message ? h('div', { className: 'ap-guard-message' }, String(issue.message)) : null,
        issue.hint ? h('div', { className: 'ap-guard-hint' }, String(issue.hint)) : null,
        issue.code === 'REPLY_REPETITION' && issue.chars
          ? h('div', { className: 'ap-guard-meta' }, `已拦截异常正文约 ${Number(issue.chars).toLocaleString('en-US')} 字符；工具过程与已落盘文件不受影响。`)
          : null,
        issue.preview
          ? h('details', { className: 'ap-guard-preview' },
            h('summary', null, '查看开头 / 结尾片段'),
            h('pre', null, String(issue.preview)))
          : null);
    }

    /** Line-level diff (LCS). Bounded so a huge rewrite degrades instead of freezing. */
    function diffLines(before, after) {
      const a = before ? String(before).split('\n') : [];
      const b = after ? String(after).split('\n') : [];
      if (a.length * b.length > 60000) {
        return [{ type: 'same', text: '（改动过大，已省略逐行对比）' }];
      }
      const n = a.length;
      const m = b.length;
      const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
      for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
          table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
        }
      }
      const rows = [];
      let i = 0;
      let j = 0;
      while (i < n && j < m) {
        if (a[i] === b[j]) { rows.push({ type: 'same', text: a[i] }); i++; j++; }
        else if (table[i + 1][j] >= table[i][j + 1]) { rows.push({ type: 'del', text: a[i] }); i++; }
        else { rows.push({ type: 'add', text: b[j] }); j++; }
      }
      while (i < n) rows.push({ type: 'del', text: a[i++] });
      while (j < m) rows.push({ type: 'add', text: b[j++] });
      return rows;
    }

    /** Cache finished messages' rendered output so re-renders do not rebuild the DOM. */
    const markdownCache = new Map();
    function renderMarkdownCached(text) {
      const hit = markdownCache.get(text);
      if (hit) return hit;
      const blocks = renderMarkdown(text);
      if (markdownCache.size > 60) markdownCache.clear();
      markdownCache.set(text, blocks);
      return blocks;
    }

    /** One file change: header with counts, collapsed body, click to expand. */
    function DiffBlock({ diff }) {
      const [open, setOpen] = React.useState(false);
      const rows = React.useMemo(() => {
        if (typeof diff.patch === 'string') {
          return diff.patch.split('\n').map((line) => ({
            type: line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : 'same',
            text: line.slice(1),
          }));
        }
        return diffLines(diff.before, diff.after);
      }, [diff]);
      const added = rows.filter((row) => row.type === 'add').length;
      const removed = rows.filter((row) => row.type === 'del').length;
      const PREVIEW = 22;
      const shown = open ? rows : rows.slice(0, PREVIEW);
      return h('div', { className: 'ap-diff' },
      h('div', { className: 'ap-diff-head', onClick: () => setOpen(!open) },
        h('span', { className: 'ap-act-chevron' }, h(QuietIcon, { name: 'chevron', size: 12, open })),
        h('span', { className: 'ap-diff-path', title: diff.path }, diff.path || '（未报告文件名）'),
        h('span', { className: 'ap-diff-stat' }, `+${added} −${removed}`),
        h('span', { className: 'ap-diff-toggle' }, open ? '收起' : `展开 ${rows.length} 行`)),
      open ? h('pre', { className: 'ap-diff-body' },
        shown.map((row, index) => h('div', {
          key: index,
          className: `ap-diff-line is-${row.type}`,
        }, `${row.type === 'add' ? '+' : row.type === 'del' ? '−' : ' '} ${row.text === '' ? ' ' : row.text}`))) : null);
    }

    /** Read a File as a data URL. */
    function readAsDataUrl(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error ?? new Error('read failed'));
        reader.readAsDataURL(file);
      });
    }

    /** Downscale an image so one screenshot does not turn into a 20 MB request. */
    async function shrinkImage(file, max = 1200) {
      const url = URL.createObjectURL(file);
      try {
        const image = await new Promise((resolve, reject) => {
          const element = new Image();
          element.onload = () => resolve(element);
          element.onerror = () => reject(new Error('图片解码失败'));
          element.src = url;
        });
        const scale = Math.min(1, max / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(2, Math.round(image.width * scale));
        canvas.height = Math.max(2, Math.round(image.height * scale));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', 0.85);
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    /** Neither CLI accepts video: take a few stills and send those as images. */
    async function videoFrames(file, count = 3) {
      const url = URL.createObjectURL(file);
      const video = document.createElement('video');
      video.src = url;
      video.muted = true;
      video.playsInline = true;
      try {
        await new Promise((resolve, reject) => {
          video.onloadedmetadata = () => resolve();
          video.onerror = () => reject(new Error('视频解码失败'));
        });
        const duration = Number.isFinite(video.duration) ? video.duration : 0;
        const frames = [];
        for (let index = 0; index < count; index += 1) {
          const at = duration > 0 ? (duration * (index + 0.5)) / count : 0;
          await new Promise((resolve) => {
            video.onseeked = () => resolve();
            video.currentTime = at;
          });
          const scale = Math.min(1, 960 / Math.max(video.videoWidth || 1, video.videoHeight || 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(2, Math.round((video.videoWidth || 2) * scale));
          canvas.height = Math.max(2, Math.round((video.videoHeight || 2) * scale));
          canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
          frames.push(canvas.toDataURL('image/jpeg', 0.82));
        }
        return frames;
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    /** A stored tool entry is `{name, detail}`; older threads stored a single string. */
    const toolLabel = (tool) => {
      if (tool && typeof tool === 'object') {
        return tool.detail ? `${tool.name}: ${tool.detail}` : String(tool.name ?? '');
      }
      return String(tool ?? '');
    };
    const toolParts = (tool) => {
      if (tool && typeof tool === 'object') {
        return { name: String(tool.name ?? 'tool'), detail: String(tool.detail ?? ''), args: tool.args };
      }
      const text = String(tool ?? '');
      const at = text.indexOf(': ');
      return at > 0 ? { name: text.slice(0, at), detail: text.slice(at + 2) } : { name: 'tool', detail: text };
    };

    /** Pull a checklist out of a TodoWrite / plan-style tool call, if it is one. */
    const TODO_TOOL = /todo|update_plan|plan\b/i;
    const parseTodos = (tool) => {
      if (!tool || !TODO_TOOL.test(tool.name || '')) return null;
      let parsed = null;
      for (const raw of [tool.args, tool.detail]) {
        if (!raw || typeof raw !== 'string') continue;
        try { parsed = JSON.parse(raw); break } catch { /* not json */ }
      }
      if (!parsed || typeof parsed !== 'object') return null;
      const list = parsed.todos ?? parsed.items ?? parsed.plan ?? parsed.steps ?? parsed.tasks;
      if (!Array.isArray(list) || list.length === 0) return null;
      return list.map((entry) => (typeof entry === 'string'
        ? { content: entry, status: 'pending' }
        : {
          content: String(entry.content ?? entry.step ?? entry.title ?? entry.text ?? ''),
          status: String(entry.status ?? entry.state ?? 'pending'),
        })).filter((entry) => entry.content);
    };


    /** The plan the agent is working through, shown the way its own client does. */
    function TodoCard({ todos }) {
      const done = todos.filter((todo) => /completed|done/i.test(todo.status)).length;
      return h('div', { className: 'ap-todo' },
        h('div', { className: 'ap-todo-head' },
          h('span', { className: 'ap-todo-title' }, '计划'),
          h('span', { className: 'ap-todo-count' }, `${done}/${todos.length}`)),
        todos.map((todo, index) => h('div', {
          key: index,
          className: `ap-todo-item is-${/completed|done/i.test(todo.status) ? 'done'
            : /progress|active/i.test(todo.status) ? 'doing' : 'todo'}`,
        },
        h('span', { className: 'ap-todo-mark' }, h(QuietIcon, {
          name: /completed|done/i.test(todo.status || '') ? 'check' : /progress|active/i.test(todo.status || '') ? 'doing' : 'ring',
          size: 12,
        })),
        h('span', { className: 'ap-todo-text' }, todo.content))));
    }

/** A quiet line icon per tool family, the way native clients badge each call. */
const toolGlyph = (name) => {
  const n = String(name || '').toLowerCase();
  const pick = /bash|shell|exec|command/.test(n) ? 'shell'
    : /read|view|cat/.test(n) ? 'file'
      : /edit|write|patch|apply/.test(n) ? 'pencil'
        : /grep|search|find|glob/.test(n) ? 'search'
          : /todo|plan/.test(n) ? 'listChecks'
            : /web|fetch|http/.test(n) ? 'globe'
              : /task|agent/.test(n) ? 'layers'
                : 'dot';
  return h(QuietIcon, { name: pick, size: 14 });
};

    /** The label of the "use whatever the config says" option. */
    const modelDefaultLabel = (models) => (models.current ? `默认（${models.current}）` : '默认');

    /** Models the CLI config names, minus the configured one (already the default). */
    const modelChoices = (models) => [...new Set((models.options || [])
      .filter((name) => name && name !== models.current))];

    /**
     * Native terminal tab: loads the vendored xterm.js once, spawns the CLI's
     * own TUI through the host PTY and pipes bytes both ways. The panel supplies
     * only the glass — every key, prompt and screen comes from the CLI itself.
     */
    let xtermLoader = null;
    const loadXterm = () => {
      if (window.Terminal) return Promise.resolve(window.Terminal);
      if (xtermLoader) return xtermLoader;
      xtermLoader = new Promise((resolve, reject) => {
        if (!document.querySelector('link[data-ap-xterm]')) {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = '/dsh-ai-panel/static?file=xterm.css';
          link.dataset.apXterm = '1';
          document.head.appendChild(link);
        }
        // The fit addon is what makes the screen actually fill the pane: without
        // it xterm keeps its default 24 rows no matter how tall the container is
        // (that was the "terminal only uses the top half" report).
        const fit = document.createElement('script');
        fit.src = '/dsh-ai-panel/static?file=addon-fit.js';
        fit.onload = () => {};
        fit.onerror = () => {};
        document.head.appendChild(fit);
        const script = document.createElement('script');
        script.src = '/dsh-ai-panel/static?file=xterm.js';
        script.onload = () => (window.Terminal ? resolve(window.Terminal) : reject(new Error('xterm 未就绪')));
        script.onerror = () => reject(new Error('xterm 下载失败'));
        document.head.appendChild(script);
      });
      return xtermLoader;
    };
    const toB64 = (text) => btoa(unescape(encodeURIComponent(text)));

    /* 终端 TUI 一旦切到备用屏（`?1049h`），xterm 的滚动缓冲就不再生效 ——
       这是终端本身的行为，不是面板的 bug。为了还能往回看，面板同时在
       客户端留一份**去掉转义序列的纯文本**（上限 40000 字符），用「回看」
       切过去就是可自由滚动的日志。 */
    const stripAnsi = (text) => String(text)
      .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, '')
      .replace(/\u001b[PX^_][^\u001b]*\u001b\\/g, '')
      .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
      .replace(/\u001b[()*+][A-Za-z0-9]/g, '')
      .replace(/\u001b[=>]/g, '');

    function PtyTerminal({ cli, session, onSession }) {
      const hostRef = React.useRef(null);
      // The thread id is fixed for the lifetime of this terminal instance. If
      // a fresh Codex TUI reports the session it just created, the panel store
      // learns it (onSession) but this PTY must NOT restart just because the
      // prop changed — otherwise the running TUI would be killed mid-turn.
      const initialSessionRef = React.useRef(session || '');
      const [status, setStatus] = React.useState('连接中…');
      const [logOpen, setLogOpen] = React.useState(false);
      const [logText, setLogText] = React.useState('');
      const logRef = React.useRef({ raw: '', text: '' });
      React.useEffect(() => {
        let term = null;
        let source = null;
        let id = null;
        let disposed = false;
        let observer = null;
        // Telemetry: the pane reports its own state to the host so a stuck
        // "连接中…" can be diagnosed from numbers instead of a screenshot.
        let frames = 0;
        const startSession = initialSessionRef.current;
        const report = (patch) => fetch('/dsh-ai-panel/term-geom', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ cli, session: startSession, frames, ...patch }),
        }).catch(() => {});
        (async () => {
          try {
            const Terminal = await loadXterm();
            if (disposed || !hostRef.current) return;
            term = new Terminal({
              cursorBlink: true,
              fontSize: 12.5,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
              scrollback: 5000,
              theme: {
                background: '#0e1015', foreground: '#e2e8f0', cursor: '#e2e8f0',
                selectionBackground: 'rgba(127,127,127,.35)',
              },
            });
            term.open(hostRef.current);
            report({ stage: 'opened', cols: term.cols, rows: term.rows });
            // Size the screen to the pane before the PTY starts, then keep it
            // fitted on every resize (panel width drag, details rail toggle,
            // window resize). Both halves of the loop must move together: the
            // renderer (term.resize) and the CLI (pty-resize), or the TUI draws
            // a screen the real pty does not have.
            let fitAddon = null;
            if (window.FitAddon && window.FitAddon.FitAddon) {
              fitAddon = new window.FitAddon.FitAddon();
              term.loadAddon(fitAddon);
              try { fitAddon.fit(); } catch { /* container not measured yet */ }
            }
            const cols = Math.max(40, term.cols || Math.floor((hostRef.current.clientWidth || 800) / 7.6));
            const rows = Math.max(10, term.rows || Math.floor((hostRef.current.clientHeight || 400) / 17));
            term.onData((data) => {
              if (!id) return;
              fetch('/dsh-ai-panel/pty-input', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ id, b64: toB64(data) }),
              }).catch(() => {});
            });
            source = new EventSource(`/dsh-ai-panel/pty?cli=${encodeURIComponent(cli)}&cols=${cols}&rows=${rows}${startSession ? `&session=${encodeURIComponent(startSession)}` : ''}`);
            source.onmessage = (event) => {
              let payload;
              try { payload = JSON.parse(event.data); } catch { return; }
              if (payload.id) id = payload.id;
              if (payload.kind === 'data' && payload.b64) {
                const bytes = Uint8Array.from(atob(payload.b64), (c) => c.charCodeAt(0));
                term.write(bytes);
                const decoded = { text: new TextDecoder().decode(bytes) };
                frames += 1;
                if (frames === 1 || frames === 5) report({ stage: 'streaming', rows: term.rows, cols: term.cols });
                // 同时攒一份纯文本回看（TUI 用备用屏时 xterm 的缓冲不生效）
                {
                  const chunk = String(decoded.text ?? '');
                  logRef.current.raw = `${logRef.current.raw}${chunk}`.slice(-60000);
                  const text = stripAnsi(logRef.current.raw).replace(/\r/g, '')
                    .split('\n').map((line) => line.replace(/[ \t]+\n$/g, ''))
                    .join('\n');
                  logRef.current.text = text.slice(-40000);
                  setLogText(logRef.current.text);
                }
                setStatus((now) => (now === '运行中' ? now : '运行中'));
              } else if (payload.kind === 'started') {
                report({ stage: 'started' });
              } else if (payload.kind === 'session' && payload.sessionId) {
                // A fresh Codex TUI created a brand-new thread: adopt its id so
                // the chat side can auto-sync from the very first terminal turn.
                try { onSession?.(payload.sessionId); } catch { /* best effort */ }
              } else if (payload.kind === 'info') {
                report({ stage: 'info', text: payload.text });
                setStatus(payload.text || '');
              } else if (payload.kind === 'exit') {
                report({ stage: 'exit', code: payload.code });
                setStatus(payload.code
                  ? `已退出（${payload.code}）：若是刚重载过插件或按过停止，重开这个页签即可`
                  : '已退出（正常结束）');
              } else if (payload.kind === 'error') {
                report({ stage: 'error', text: payload.error });
                setStatus(payload.error);
              }
            };
            source.onerror = () => {
              report({ stage: 'sse-error', readyState: source ? source.readyState : null });
              setStatus('连接中断');
            };
            // A resize must reach both sides: the renderer redraws, the CLI
            // re-lays-out its TUI. Only then does the whole pane get used.
            const refit = () => {
              if (disposed || !hostRef.current) return;
              if (fitAddon) {
                try { fitAddon.fit(); } catch { return; }
              }
              if (!id) return;
              fetch('/dsh-ai-panel/pty-resize', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ id, cols: term.cols, rows: term.rows }),
              }).catch(() => {});
            };
            observer = new window.ResizeObserver(refit);
            observer.observe(hostRef.current);
            // Retry the fit a few times: the first one runs before the browser
            // has finished laying the pane out (the body was just hidden), so
            // it can compute a screen much shorter than the box — that is what
            // "the terminal only fills the top half" looks like.
            [0, 60, 200, 600, 1200].forEach((delay) => setTimeout(refit, delay));
            // Report the measured geometry back to the host so a wrong pane can
            // be diagnosed from numbers instead of a screenshot.
            setTimeout(() => {
              const host = hostRef.current;
              if (!host || disposed) return;
              const wrap = host.closest('.ap-body-wrap');
              const pane = host.closest('.ap-term');
              fetch('/dsh-ai-panel/term-geom', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  cli,
                  wrapH: wrap ? wrap.getBoundingClientRect().height : null,
                  paneH: pane ? pane.getBoundingClientRect().height : null,
                  hostH: host.getBoundingClientRect().height,
                  hostW: host.getBoundingClientRect().width,
                  rows: term.rows,
                  cols: term.cols,
                  winH: window.innerHeight,
                }),
              }).catch(() => {});
            }, 1500);
            // If nothing paints for a while, say so instead of leaving the user
            // on an eternal "连接中…": some TUIs only redraw on first keystroke.
            setTimeout(() => {
              if (disposed || frames > 0) return;
              report({ stage: 'silent' });
              setStatus('已连上但没有输出（按一下回车试试）');
            }, 8000);
          } catch (error) {
            setStatus(String((error && error.message) || error));
          }
        })();
        return () => {
          disposed = true;
          try { if (observer) observer.disconnect(); } catch { /* already gone */ }
          try { if (source) source.close(); } catch { /* closed */ }
          if (id) {
            fetch('/dsh-ai-panel/pty-close', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ id }),
            }).catch(() => {});
          }
          try { if (term) term.dispose(); } catch { /* disposed */ }
        };
      }, [cli]);
      return h('div', { className: 'ap-term' },
        h('div', { className: 'ap-term-bar' },
          h('span', { className: 'ap-term-dot' }),
          h('span', null, `${label(cli)} 原生终端 · ${status}`),
          h('span', { className: 'ap-spacer' }),
          h('button', {
            type: 'button',
            className: `ap-chip${logOpen ? ' is-on' : ''}`,
            title: 'TUI 用备用屏时鼠标滚不动，这里是可以自由滚动的纯文本回看',
            onClick: () => setLogOpen((value) => !value),
          }, logOpen ? '回到终端' : '回看'),
          h('button', {
            type: 'button',
            className: 'ap-chip',
            title: (cli === 'claude' || cli === 'codex')
              ? '把终端里这段会话的最新对话同步进上面的聊天（终端与聊天是同一个 CLI 会话）'
              : '这个 agent 的转写格式还没适配，暂时只能同步 claude / codex',
            disabled: (cli !== 'claude' && cli !== 'codex') || !session,
            onClick: async () => {
              try {
                const response = await fetch(`/dsh-ai-panel/session?cli=${encodeURIComponent(cli)}&id=${encodeURIComponent(session)}`);
                const data = await response.json();
                const incoming = (data.messages || [])
                  .filter((message) => message && ((message.text || '').trim() || message.replyIssue))
                  .map((message) => {
                    const safe = normalizeReplyMessage({
                      role: message.role === 'user' ? 'user' : 'assistant',
                      text: message.text || '',
                      done: true,
                      ...(message.replyIssue ? { replyIssue: message.replyIssue } : {}),
                    });
                    return {
                      role: safe.role,
                      text: safe.replyIssue ? '' : safe.text,
                      ...(safe.replyIssue ? { replyIssue: safe.replyIssue } : {}),
                      done: true,
                      fromTerminal: true,
                    };
                  });
                if (!incoming.length) { setStatus('终端会话里还没有可同步的对话'); return; }
                let added = 0;
                store.patchThread((thread) => {
                  if (thread.sessionId !== session) return thread;
                  const before = thread.messages.length;
                  const merged = mergeTranscriptMessages(thread, incoming);
                  added = merged.messages.length - before;
                  return merged;
                });
                setStatus(added ? `已把终端里的 ${added} 条新对话同步过来` : '对话已经是最新的');
              } catch (error) {
                setStatus(`同步失败：${String((error && error.message) || error)}`);
              }
            },
          }, '同步到对话'),
          h('button', {
            type: 'button',
            className: 'ap-chip',
            title: '把这段终端文本复制出来',
            onClick: () => {
              const text = logRef.current.text;
              if (!text) return;
              if (navigator.clipboard?.writeText) { void navigator.clipboard.writeText(text); return; }
              const area = document.createElement('textarea');
              area.value = text;
              document.body.appendChild(area);
              area.select();
              try { document.execCommand('copy') } catch { /* ignore */ }
              area.remove();
            },
          }, '复制')),
        // ★ 终端容器必须一直挂着（display:none 可以），否则 xterm 的 DOM 被卸载，
        //   切回来就变成一个空白的终端实例。
        h('div', { className: 'ap-term-host', ref: hostRef, style: logOpen ? { display: 'none' } : undefined }),
        logOpen
          ? h('div', { className: 'ap-term-log' }, logText || '（还没有输出）')
          : null);
    }

    /**
     * Everything the CLI did on the way to the answer — tool calls, thinking,
     * edits — folded into one row. The answer itself stays outside: this is
     * process, the user reads the result.
     */
    function ActivityBlock({ message, live }) {
      const [open, setOpen] = React.useState(false);
      const tools = (message.tools || []).map(toolParts);
      const diffs = message.diffs || [];
      const todos = tools.map(parseTodos).filter(Boolean).pop() || null;
      if (tools.length === 0 && diffs.length === 0 && !todos) return null;

      const summary = [];
      if (tools.length) {
        // Name the work the way the host UI does ("Bash ×3 · Read ×2"), capped
        // so a long run still fits on one line.
        const counts = new Map();
        for (const tool of tools) counts.set(tool.name, (counts.get(tool.name) ?? 0) + 1);
        const named = [...counts.entries()].slice(0, 3)
          .map(([name, count]) => (count > 1 ? `${name} ×${count}` : name));
        if (counts.size > 3) named.push('…');
        summary.push(named.join(' · '));
      }
      if (diffs.length) summary.push(`${diffs.length} 处改动`);
      const latest = tools[tools.length - 1];

      return h('div', null,
      todos ? h(TodoCard, { todos }) : null,
      h('div', { className: 'ap-act' },
      h('button', {
        type: 'button',
        className: `ap-act-head${open ? ' is-open' : ''}`,
        onClick: () => setOpen(!open),
        'aria-expanded': open,
        title: open ? '收起过程' : '展开过程（工具调用 / 思考 / 改动）',
      },
      h('span', { className: 'ap-act-chevron' }, h(QuietIcon, { name: 'chevron', size: 12, open })),
      h('span', { className: 'ap-act-summary' }, summary.join(' · ')),
      live && latest
        ? h('span', { className: 'ap-act-live' }, `${latest.name}${latest.detail ? ` · ${latest.detail}` : ''}`)
        : null),
      open
        ? h('div', { className: 'ap-act-body' },
          tools.length
            ? h('div', { className: 'ap-act-tools' },
              tools.map((tool, index) => h('div', { key: index, className: 'ap-tool-row' },
                h('span', { className: 'ap-tool-glyph' }, toolGlyph(tool.name)),
                h('span', { className: 'ap-tool-name' }, tool.name),
                h('span', { className: 'ap-tool-detail' }, tool.detail || '（无参数）'))))
            : null,
          diffs.length
            ? h('div', { className: 'ap-diffs' },
              diffs.map((diff, index) => h(DiffBlock, { key: index, diff })))
            : null)
        : null));
    }

    /**
     * A real permission gate: the CLI is not guessing, it is waiting. Pending
     * cards carry 允许一次 / 拒绝 / 全部允许（仅本 Claude 会话后续审批）；
     * answered ones collapse to one line of verdict.
     */
    function ApprovalCard({ item, onDecide }) {
      const decided = item.decided;
      if (decided) {
        const allowish = decided === 'allow' || decided === 'allow_all' || decided === 'auto';
        const verdict = decided === 'allow' ? '已允许一次'
          : decided === 'allow_all' ? '已全部允许（本会话后续免审批）'
            : decided === 'auto' ? '已随「全部允许」自动放行'
              : decided === 'timeout' ? '超时未回应（按拒绝）' : '已拒绝';
        return h('div', { className: `ap-approval is-${decided}` },
          h('span', { className: 'ap-approval-mark' }, h(QuietIcon, { name: allowish ? 'check' : 'x', size: 14 })),
          h('span', { className: 'ap-approval-detail' }, item.detail),
          h('span', { className: 'ap-approval-state' }, verdict));
      }
      return h('div', { className: 'ap-approval is-pending' },
        h('div', { className: 'ap-approval-head' },
          h('span', { className: 'ap-approval-mark' }, '?'),
          h('span', { className: 'ap-approval-title' }, `${item.tool} 请求执行`)),
        h('div', { className: 'ap-approval-detail' }, item.detail),
        item.args
          ? h('details', { className: 'ap-approval-args' },
            h('summary', null, '完整参数'),
            h('pre', null, item.args))
          : null,
        h('div', { className: 'ap-approval-actions' },
          h('button', {
            type: 'button', className: 'ap-approval-btn is-allow', onClick: () => onDecide(item.id, 'allow'),
          }, '允许一次'),
          h('button', {
            type: 'button', className: 'ap-approval-btn is-deny', onClick: () => onDecide(item.id, 'deny'),
          }, '拒绝'),
          h('button', {
            type: 'button', className: 'ap-approval-btn is-allow-all', title: '本会话后续审批自动允许；新开会话或重启后恢复逐次确认',
            onClick: () => onDecide(item.id, 'allow_all'),
          }, '全部允许')));
    }

    /**
     * Reasoning, on demand. Closed by default (the answer is what you read),
     * one click to read how it got there — including while it is still running,
     * where the header carries the live signal instead of a bare "…".
     */
    function ThinkBlock({ text, live }) {
      const [open, setOpen] = React.useState(false);
      const value = String(text || '');
      if (!value && !live) return null;
      const chars = value.replace(/\s+/g, '').length;
      const head = !value
        ? '正在思考…'
        : live ? `思考中 · ${chars} 字` : `思考过程 · ${chars} 字`;
      return h('div', { className: 'ap-think-block' },
        h('button', {
          type: 'button',
          className: `ap-think-head${open ? ' is-open' : ''}`,
          onClick: () => setOpen(!open),
          'aria-expanded': open,
          title: open ? '收起思考过程' : '展开思考过程',
        },
        h('span', { className: 'ap-think-chevron' }, h(QuietIcon, { name: 'chevron', size: 12, open })),
        h('span', null, head),
        live ? h('span', { className: 'ap-think-live' }, '· · ·') : null),
        open && value ? h('div', { className: 'ap-think-body' }, value) : null);
    }

    // ── Minimal Markdown ────────────────────────────────────────────────────
    // Both CLIs answer in Markdown (tables, code fences, lists). Dumped as raw
    // text a table is unreadable, and a Client plugin may not import Harness or
    // third-party packages, so this is a small self-contained block parser.
    const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    const RULE = '1px solid var(--dsw-border, rgba(127,127,127,0.28))';
    const FAINT = 'var(--dsw-text-muted, #64748b)';

/**
 * Per-turn actions are icon-only and muted, the way the harness's own turn
 * actions look: they sit right under the answer, so anything coloured or
 * wordy competes with the text the user is actually reading.
 */
const TURN_ACTION_ICONS = {
  retry: [
    h('path', { key: 'a', d: 'M21 12a9 9 0 1 1-3-6.7' }),
    h('path', { key: 'b', d: 'M21 3v6h-6' }),
  ],
  fork: [
    h('path', { key: 'a', d: 'M6 3v18' }),
    h('path', { key: 'b', d: 'M6 9h6a4 4 0 0 1 4 4v6' }),
    h('circle', { key: 'c', cx: 6, cy: 21, r: 1.6 }),
    h('circle', { key: 'd', cx: 16, cy: 19, r: 1.6 }),
  ],
  copy: [
    h('rect', { key: 'a', x: 9, y: 9, width: 12, height: 12, rx: 2 }),
    h('path', { key: 'b', d: 'M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1' }),
  ],
}

function turnActionIcon(name) {
  return h('svg', {
    viewBox: '0 0 24 24',
    width: 15,
    height: 15,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  }, TURN_ACTION_ICONS[name])
}

/**
 * Row icons of the composer's 「＋」 menu: the same quiet line style as the
 * turn actions, one glyph per kind of thing the menu can do.
 */
const MENU_ICONS = {
  image: [
    h('rect', { key: 'a', x: 3, y: 4.5, width: 18, height: 15, rx: 2.5 }),
    h('circle', { key: 'b', cx: 8.5, cy: 9.5, r: 1.6 }),
    h('path', { key: 'c', d: 'M21 15.5l-4.6-4.6L6.5 20' }),
  ],
  box: [
    h('path', { key: 'a', d: 'M21 8l-9-5-9 5v8l9 5 9-5V8z' }),
    h('path', { key: 'b', d: 'M3.4 8L12 12.8 20.6 8' }),
    h('path', { key: 'c', d: 'M12 12.8V21' }),
  ],
  compact: [
    h('path', { key: 'a', d: 'M4 9h16M4 15h16' }),
    h('path', { key: 'b', d: 'M9 4l3 3 3-3' }),
    h('path', { key: 'c', d: 'M9 20l3-3 3 3' }),
  ],
  stop: [
    h('rect', { key: 'a', x: 6.5, y: 6.5, width: 11, height: 11, rx: 2 }),
  ],
  cost: [
    h('circle', { key: 'a', cx: 12, cy: 12, r: 9 }),
    h('path', { key: 'b', d: 'M15 9.2c-.4-.9-1.5-1.5-3-1.5-1.7 0-3 .8-3 2s1.2 1.8 3 2.1 3 .9 3 2.2-1.3 2-3 2c-1.6 0-2.8-.7-3.1-1.8' }),
    h('path', { key: 'c', d: 'M12 6v12' }),
  ],
  help: [
    h('circle', { key: 'a', cx: 12, cy: 12, r: 9 }),
    h('path', { key: 'b', d: 'M9.6 9.3a2.5 2.5 0 1 1 3.6 2.3c-.7.4-1.2 1-1.2 1.9' }),
    h('path', { key: 'c', d: 'M12 17h.01' }),
  ],
  new: [
    h('path', { key: 'a', d: 'M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H12l-4.5 4v-4H5.5A1.5 1.5 0 0 1 4 14.5z' }),
    h('path', { key: 'b', d: 'M12 7.5v5M9.5 10h5' }),
  ],
  history: [
    h('circle', { key: 'a', cx: 12, cy: 12, r: 9 }),
    h('path', { key: 'b', d: 'M12 7v5l3.2 2' }),
  ],
  export: [
    h('path', { key: 'a', d: 'M12 4v11' }),
    h('path', { key: 'b', d: 'M7.5 11l4.5 4.5 4.5-4.5' }),
    h('path', { key: 'c', d: 'M5 19.5h14' }),
  ],
}

function menuIcon(name) {
  return h('svg', {
    viewBox: '0 0 24 24',
    width: 16,
    height: 16,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  }, MENU_ICONS[name] || [])
}

    // Bold before italic, and every pair pattern is lazy with a "not this
    // delimiter" guard so `**粗体里有 *斜体***` still matches as one bold run
    // instead of stranding a star. Code spans come first so their contents are
    // never re-parsed.
    const INLINE_SOURCE = [
      '`[^`\\n]+`',
      '\\*\\*(?:(?!\\*\\*)[^\\n])*?\\*\\*',
      '__(?:(?!__)[^\\n])*?__',
      '~~(?:(?!~~)[^\\n])*?~~',
      '\\*(?:(?!\\*)[^\\n])*?\\*',
      // No single-underscore emphasis: it would eat `some_var_name`.
      '\\[[^\\]\\n]+\\]\\([^)\\s]+\\)',
    ].join('|');
    /** Longest inline run this parser will format; beyond it the text is left alone. */
    const INLINE_LIMIT = 4000;

    function renderInline(text, keyBase) {
      const nodes = [];
      if (text.length > INLINE_LIMIT) return [text];
      // A fresh matcher per call: nested emphasis recurses, and a shared /g/
      // matcher would have its lastIndex clobbered by the inner call — which
      // spins this loop forever and takes the whole renderer down.
      const pattern = new RegExp(INLINE_SOURCE, 'g');
      let cursor = 0;
      let index = 0;
      let match;
      while ((match = pattern.exec(text)) !== null) {
        if (match.index > cursor) nodes.push(text.slice(cursor, match.index));
        const token = match[0];
        const key = `${keyBase}-i${index++}`;
        if (token[0] === '`') {
          nodes.push(h('code', {
            key,
            style: {
              fontFamily: MONO, fontSize: '12px', padding: '1px 4px', borderRadius: '4px',
              background: 'rgba(127,127,127,0.18)',
            },
          }, token.slice(1, -1)));
        } else if (token.startsWith('**') || token.startsWith('__')) {
          nodes.push(h('strong', { key }, renderInline(token.slice(2, -2), key)));
        } else if (token.startsWith('~~')) {
          nodes.push(h('s', { key }, renderInline(token.slice(2, -2), key)));
        } else if (token[0] === '[') {
          const split = token.indexOf('](');
          nodes.push(h('a', {
            key, href: token.slice(split + 2, -1), target: '_blank', rel: 'noreferrer',
            style: { color: 'inherit', textDecoration: 'underline' },
          }, token.slice(1, split)));
        } else {
          nodes.push(h('em', { key }, renderInline(token.slice(1, -1), key)));
        }
        cursor = match.index + token.length;
      }
      if (cursor < text.length) nodes.push(text.slice(cursor));
      return nodes;
    }

    const splitRow = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());    const isSeparatorRow = (line) => typeof line === 'string' && /\|/.test(line) && /^[\s:|-]+$/.test(line)
      && /-/.test(line) && splitRow(line).every((cell) => /^:?-+:?$/.test(cell));
    const alignsOf = (line) => splitRow(line).map((cell) => (/^:-+:$/.test(cell)
      ? 'center' : /-+:$/.test(cell) ? 'right' : 'left'));

    function renderMarkdown(source) {
      const text = String(source ?? '').replace(/\r\n/g, '\n');
      // A pathological answer must never be able to wedge the renderer.
      if (text.length > 200000) {
        return [h('pre', {
          key: 'raw',
          style: { margin: 0, whiteSpace: 'pre-wrap', fontFamily: MONO, fontSize: '12px' },
        }, text.slice(0, 200000))];
      }
      const lines = text.split('\n');
      const startsBlock = (index) => {
        const line = lines[index];
        if (/^\s*```/.test(line)) return true;
        if (/^#{1,6}\s+/.test(line)) return true;
        if (/^\s*([-*_])\1{2,}\s*$/.test(line)) return true;
        if (/^\s*>/.test(line)) return true;
        if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) return true;
        if (/\|/.test(line) && isSeparatorRow(lines[index + 1])) return true;
        return false;
      };
      const cellStyle = (header, align) => ({
        border: RULE, padding: '4px 8px', textAlign: align || 'left', verticalAlign: 'top',
        ...(header ? { fontWeight: 600, background: 'rgba(127,127,127,0.12)', whiteSpace: 'nowrap' } : null),
      });

      const blocks = [];
      let index = 0;
      let key = 0;
      while (index < lines.length) {
        if (blocks.length > 600) {
          blocks.push(h('p', { key: 'truncated', style: { margin: 0, color: FAINT } }, '…（内容过长，其余已折叠）'));
          break;
        }
        const line = lines[index];
        if (!line.trim()) { index++; continue; }

        const fence = line.match(/^\s*```/);
        if (fence) {
          const body = [];
          index++;
          while (index < lines.length && !/^\s*```/.test(lines[index])) { body.push(lines[index]); index++; }
          index++;
          blocks.push(h('pre', {
            key: `b${key++}`,
            style: {
              margin: '0 0 8px', padding: '8px 10px', borderRadius: '6px', overflowX: 'auto',
              background: 'rgba(127,127,127,0.14)', border: RULE,
              fontFamily: MONO, fontSize: '12px', lineHeight: '18px',
            },
          }, h('code', { style: { fontFamily: 'inherit' } }, body.join('\n'))));
          continue;
        }

        const heading = line.match(/^(#{1,6})\s+(.*)$/);
        if (heading) {
          const level = Math.min(heading[1].length + 2, 6);
          blocks.push(h(`h${level}`, {
            key: `b${key}`,
            style: { margin: '10px 0 6px', fontSize: level <= 3 ? '15px' : '14px', fontWeight: 700 },
          }, renderInline(heading[2], `b${key++}`)));
          index++;
          continue;
        }

        if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
          blocks.push(h('hr', { key: `b${key++}`, style: { border: 'none', borderTop: RULE, margin: '10px 0' } }));
          index++;
          continue;
        }

        if (/\|/.test(line) && isSeparatorRow(lines[index + 1])) {
          const head = splitRow(line);
          const aligns = alignsOf(lines[index + 1]);
          index += 2;
          const rows = [];
          while (index < lines.length && lines[index].trim() && /\|/.test(lines[index])) {
            rows.push(splitRow(lines[index]));
            index++;
          }
          const tableKey = `b${key++}`;
          blocks.push(h('div', { key: tableKey, style: { overflowX: 'auto', margin: '0 0 8px' } },
            h('table', { style: { borderCollapse: 'collapse', fontSize: '12px', minWidth: '100%' } },
              h('thead', null, h('tr', null, head.map((cell, cellIndex) => h('th', {
                key: cellIndex, style: cellStyle(true, aligns[cellIndex]),
              }, renderInline(cell, `${tableKey}-h${cellIndex}`))))),
              h('tbody', null, rows.map((row, rowIndex) => h('tr', { key: rowIndex },
                row.map((cell, cellIndex) => h('td', {
                  key: cellIndex, style: cellStyle(false, aligns[cellIndex]),
                }, renderInline(cell, `${tableKey}-${rowIndex}-${cellIndex}`)))))))));
          continue;
        }

        if (/^\s*>/.test(line)) {
          const body = [];
          while (index < lines.length && /^\s*>/.test(lines[index])) {
            body.push(lines[index].replace(/^\s*>\s?/, ''));
            index++;
          }
          blocks.push(h('blockquote', {
            key: `b${key++}`,
            style: { margin: '0 0 8px', paddingLeft: '10px', borderLeft: `3px solid ${FAINT}`, color: FAINT },
          }, renderMarkdown(body.join('\n'))));
          continue;
        }

        if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
          const ordered = /^\s*\d+[.)]\s+/.test(line);
          const items = [];
          while (index < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[index])) {
            items.push(lines[index].replace(/^\s*([-*+]|\d+[.)])\s+/, ''));
            index++;
          }
          const listKey = `b${key++}`;
          blocks.push(h(ordered ? 'ol' : 'ul', {
            key: listKey, style: { margin: '0 0 8px', paddingLeft: '20px' },
          }, items.map((item, itemIndex) => h('li', {
            key: itemIndex, style: { marginBottom: '2px' },
          }, renderInline(item, `${listKey}-${itemIndex}`)))));
          continue;
        }

        const paragraph = [];
        while (index < lines.length && lines[index].trim() && !startsBlock(index)) {
          paragraph.push(lines[index]);
          index++;
        }
        const paragraphKey = `b${key++}`;
        blocks.push(h('p', { key: paragraphKey, style: { margin: '0 0 8px' } },
          renderInline(paragraph.join('\n'), paragraphKey)));
      }
      return blocks;
    }

    /** Render any panel failure visibly instead of a blank main area. */
    class Boundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { error: '' };
      }

      static getDerivedStateFromError(error) {
        return { error: String((error && error.message) || error) };
      }

      render() {
        if (this.state.error) {
          return h('div', { style: { padding: '20px', color: 'var(--dsw-alias-state-error-primary,#f87171)', fontSize: '13px' } },
            `AI 面板出错：${this.state.error}`);
        }
        return this.props.children;
      }
    }

    /**
     * Conversation state lives OUTSIDE the component, keyed by CLI.
     *
     * The main column is a keyed slot: switching to another panel unmounts this
     * one, so React state would be thrown away and coming back would look like
     * the chat vanished. A module-level store survives the unmount (and, through
     * localStorage, a page reload), so a conversation is never lost by navigating.
     */
    /** One conversation: `key` is panel-local, `sessionId` is the CLI's own id. */
    function newThread(sessionId = null, title = '') {
      return {
        key: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        sessionId, title, updatedAt: Date.now(), messages: [],
      };
    }
    let messageSeq = 0;
    /** 每条消息一个稳定 id：共享线程靠它去重合并（旧消息没有 id，按 legacy 规则兼容）。 */
    function makeMessageId(prefix = 'm') {
      messageSeq += 1;
      return `${prefix}-${Date.now().toString(36)}-${messageSeq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    }

    /**
     * ★ pi 是唯一一个「面板自己发号」的 agent：它的 rpc 事件流不报会话 id
     * （官方 docs/json.md 事件表里没有 session 事件），而 `--session-id` 的语义是
     * 「有就续、没有就建」。所以 pi 的对话一出生就带一个面板生成的 UUID，对话轮次
     * 与终端页签从一开始就指向同一个会话 —— 否则终端只能另开一个空会话。
     */
    function newThreadFor(cli, sessionId = null, title = '') {
      const generated = () => {
        try {
          if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
        } catch { /* fall through */ }
        return `pi-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      };
      return newThread(sessionId ?? (cli === 'pi' ? generated() : null), title);
    }

    /**
     * ★ 2026-12-20：聊天与终端是同一个 CLI 会话的两个入口。
     *   - 终端 TUI 写下的轮次在 rollout 里；聊天只认自己 localStorage 里的消息。
     *   - 这里把 CLI 侧 transcript 合并进当前 thread：已匹配的消息原地保留（工具、
     *     思考、产物等 UI 元数据不丢），只把 CLI 新增的轮次追加到末尾。
     *   - 用顺序对齐而不是 Set 去重：用户完全可能连续发两次「继续」。
     */
    /**
     * ★ 2026-12-27: 与服务端 reply-guard.js 同一口径的最后一道本地防线。
     * 旧版 localStorage、原生 transcript 回放、共享线程可能仍带异常长文；
     * 显示/恢复前再过一遍，重复退化或失败半成品只留下警告，不铺原文。
     * （client.js 是独立 IIFE，不能 import Node 模块，阈值与文案保持同步。）
     */
    const REPLY_GUARD_LIMITS = Object.freeze({
      minSampleChars: 4000, windowChars: 16000, ngram: 8, minDistinctRatio: 0.22, maxReplyChars: 200000,
    });
    function replyRepetitionProfile(text) {
      const compact = String(text ?? '').replace(/\s+/gu, '');
      if (compact.length < REPLY_GUARD_LIMITS.minSampleChars) return { repetitive: false };
      const window = compact.slice(-REPLY_GUARD_LIMITS.windowChars);
      const total = window.length - REPLY_GUARD_LIMITS.ngram + 1;
      const seen = new Set();
      for (let i = 0; i < total; i += 1) seen.add(window.slice(i, i + REPLY_GUARD_LIMITS.ngram));
      const distinctRatio = total > 0 ? seen.size / total : 1;
      return { repetitive: total > 0 && distinctRatio < REPLY_GUARD_LIMITS.minDistinctRatio, distinctRatio };
    }
    function makeUiReplyIssue(code, chars, extra) {
      if (code === 'REPLY_REPETITION') {
        return { code, chars, title: '模型回复出现大量重复，已隐藏异常正文',
          message: '这次回复在生成时陷入重复循环，已不能作为正常答复阅读。异常原文不再铺在对话里，避免看起来像派塔台排版坏了。',
          hint: '这不是你的操作造成的，也不会撤销已经完成的工具操作和文件。请新开对话，或从出错前那一条正常回复处分叉后再试。' };
      }
      if (code === 'REPLY_INCOMPLETE') {
        return { code, chars, title: '本轮没有正常完成，未完成的回复已隐藏',
          message: '智能体在给出最终答复前中断或报错，刚才产生的文字只是半成品，不能当作最终结果。',
          hint: '已完成的操作仍保留在上面的过程记录里。可以重发一次；如果这条线程反复失败，请新开对话或从出错前的正常回复处分叉。' };
      }
      return { code: 'REPLY_TOO_LONG', chars, title: '回复过长，完整正文未直接展开',
        message: `这次回复超过安全展示上限（${Number(chars || 0).toLocaleString('en-US')} 字符），为了避免页面卡顿，没有把全文铺进气泡。`,
        hint: '可以新开对话把任务拆小，或到该 CLI 自己的会话记录里查看完整输出。下面的只是开头与结尾片段，不代表全文。',
        ...(extra?.preview ? { preview: extra.preview } : {}) };
    }
    function reviewReplyTextForUi(text, options = {}) {
      const raw = String(text ?? '');
      if (!raw.trim()) return null;
      const profile = replyRepetitionProfile(raw);
      if (profile.repetitive) return makeUiReplyIssue('REPLY_REPETITION', raw.length);
      if (options.failed) return makeUiReplyIssue('REPLY_INCOMPLETE', raw.length);
      if (raw.length > REPLY_GUARD_LIMITS.maxReplyChars) {
        return makeUiReplyIssue('REPLY_TOO_LONG', raw.length, {
          preview: `${raw.slice(0, 1400)}\n\n…（中间未展开）…\n\n${raw.slice(-500)}`,
        });
      }
      return null;
    }
    function normalizeReplyMessage(message) {
      if (!message || typeof message !== 'object' || message.role === 'user') return message;
      if (message.replyIssue) return { ...message, text: '' };
      const text = typeof message.text === 'string' ? message.text : '';
      if (!text.trim()) return message;
      const issue = reviewReplyTextForUi(text, { failed: Boolean(message.error) && message.done !== false });
      return issue ? { ...message, text: '', replyIssue: issue } : message;
    }

    const sameTranscriptMessage = (left, right) => {
      if (!left || !right) return false;
      if ((left.role === 'user' ? 'user' : 'assistant') !== (right.role === 'user' ? 'user' : 'assistant')) return false;
      const li = left.replyIssue, ri = right.replyIssue;
      if (li || ri) return li?.code === ri?.code && Number(li?.chars || 0) === Number(ri?.chars || 0);
      return String(left.text ?? '').trim() === String(right.text ?? '').trim();
    };

    function mergeTranscriptMessages(thread, incoming) {
      const canonical = (Array.isArray(incoming) ? incoming : [])
        .filter((message) => message && ((typeof message.text === 'string' && message.text.trim()) || message.replyIssue))
        .map((message) => {
          const safe = normalizeReplyMessage({
            ...message,
            role: message.role === 'user' ? 'user' : 'assistant',
            text: typeof message.text === 'string' ? message.text.trim() : '',
            done: true,
            ...(message.replyIssue ? { replyIssue: message.replyIssue } : {}),
          });
          return {
            role: safe.role,
            text: safe.replyIssue ? '' : safe.text,
            done: true,
            ...(safe.replyIssue ? { replyIssue: safe.replyIssue } : {}),
          };
        });
      if (!canonical.length) return thread;
      const current = Array.isArray(thread.messages) ? thread.messages : [];
      let i = 0;
      let j = 0;
      while (i < current.length && j < canonical.length) {
        if (sameTranscriptMessage(current[i], canonical[j])) { i += 1; j += 1; continue; }
        // UI 可能有 CLI 里不存在的消息（报错占位、主动汇报、旧版错误气泡），
        // 也可能 CLI 里多出 UI 尚未拉到的消息；朝更近的匹配跳一步。
        const nextInCurrent = current.findIndex((message, index) => index > i && sameTranscriptMessage(message, canonical[j]));
        const nextInCanonical = canonical.findIndex((message, index) => index > j && sameTranscriptMessage(message, current[i]));
        if (nextInCurrent >= 0 && (nextInCanonical < 0 || nextInCurrent - i <= nextInCanonical - j)) i = nextInCurrent;
        else if (nextInCanonical >= 0) j = nextInCanonical;
        else i += 1;
      }
      if (j >= canonical.length) return thread;
      const fresh = canonical.slice(j).map((message) => ({ ...message, fromTerminal: true }));
      return { ...thread, messages: [...current, ...fresh], updatedAt: Date.now() };
    }

    // ★ 2026-12-28：每个标签页一个 id，用来在多标签之间仲裁「谁来发下一条排队消息」。
    const PANEL_TAB_ID = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    function createConversationStore(cli) {
      const STORAGE_KEY = `dsh-ai-panel:${cli}`;
      // ★ 2026-12-28：待发队列单独一个键，跨标签页共享。主键里仍保留一份兼容旧版。
      const QUEUE_KEY = `dsh-ai-panel-queue:${cli}`;
      const readSharedQueue = () => {
        try {
          const raw = window.localStorage.getItem(QUEUE_KEY);
          if (!raw) return null;
          const items = JSON.parse(raw);
          return Array.isArray(items)
            ? items.filter((item) => item && typeof item.text === 'string').slice(-20)
            : null;
        } catch { return null; }
      };
      const MAX_THREADS = 24;
      const MAX_MESSAGES = 200;
      const isSharedThread = (thread) => typeof thread?.key === 'string' && thread.key.startsWith('im:');
      const hydrateSharedThread = (remote) => ({
        key: remote.key,
        sessionId: remote.sessionId ?? null,
        title: remote.title || '飞书会话',
        updatedAt: remote.updatedAt || Date.now(),
        origin: 'feishu',
        feishu: remote.feishu || null,
        messages: (Array.isArray(remote.messages) ? remote.messages : []).map((message) => ({
          ...normalizeReplyMessage(message),
          done: message.done !== false,
          tools: Array.isArray(message.tools) ? message.tools : [],
        })),
      });
      const settle = (thread) => ({
        ...thread,
        messages: thread.messages.slice(-MAX_MESSAGES).map((message) => normalizeReplyMessage({ ...message, done: true })),
      });
      const blank = () => {
        const thread = newThreadFor(cli);
        return { threads: [thread], activeKey: thread.key, input: '', busy: false, model: '', permission: '', thinking: '', queue: [] };
      };
      const restoreLocal = () => {
        try {
          const raw = window.localStorage.getItem(STORAGE_KEY);
          if (!raw) return blank();
          const saved = JSON.parse(raw);
          // Older builds stored one conversation flat; migrate it into a thread.
          if (Array.isArray(saved.messages)) {
            const thread = settle({ ...newThreadFor(cli, saved.sessionId || null), messages: saved.messages });
            return { threads: [thread], activeKey: thread.key, input: '', busy: false, model: '', permission: '', thinking: '', queue: [] };
          }
          const threads = (Array.isArray(saved.threads) ? saved.threads : [])
            .filter((thread) => thread && Array.isArray(thread.messages))
            .slice(0, MAX_THREADS)
            .map((thread) => settle({
              key: typeof thread.key === 'string' && thread.key ? thread.key : newThread().key,
              sessionId: thread.sessionId ?? null,
              title: thread.title ?? '',
              updatedAt: thread.updatedAt ?? Date.now(),
              messages: thread.messages,
              ...(typeof thread.origin === 'string' ? { origin: thread.origin } : {}),
              ...(thread.feishu && typeof thread.feishu === 'object' ? { feishu: thread.feishu } : {}),
            }));
          if (threads.length === 0) return blank();
          const activeKey = threads.some((thread) => thread.key === saved.activeKey)
            ? saved.activeKey : threads[0].key;
          return {
            threads,
            activeKey,
            input: '',
            busy: false,
            model: typeof saved.model === 'string' ? saved.model : '',
            permission: typeof saved.permission === 'string' ? saved.permission : '',
            thinking: typeof saved.thinking === 'string' ? saved.thinking : '',
            queue: Array.isArray(saved.queue) ? saved.queue.filter((item) => item && typeof item.text === 'string').slice(-20) : [],
          };
        } catch {
          return blank();
        }
      };
      // 队列以跨标签共享的那份为准：刷新后还在，另一个标签页也能看见。
      const restore = () => {
        const base = restoreLocal();
        const shared = readSharedQueue();
        return shared ? { ...base, queue: shared } : base;
      };

      const derive = (current) => {
        const active = current.threads.find((thread) => thread.key === current.activeKey) ?? current.threads[0];
        return {
          threads: current.threads,
          activeKey: active.key,
          input: current.input,
          busy: current.busy,
          model: current.model,
          permission: current.permission,
          thinking: current.thinking,
          queue: current.queue,
          messages: active.messages,
          sessionId: active.sessionId,
          title: active.title,
        };
      };

      let state = restore();
      let snapshot = derive(state);
      const listeners = new Set();
      // What the last write to localStorage held. The draft and the busy flag are
      // never persisted, so a change that leaves every field below untouched skips
      // the write: otherwise every keystroke re-serialised every conversation of
      // this agent, which is what made the box lag once a thread got long.
      const persisted = (current) => ({
        threads: current.threads,
        activeKey: current.activeKey,
        model: current.model,
        permission: current.permission,
        thinking: current.thinking,
        queue: current.queue,
      });
      // What is in storage right now is what restore() read (or a blank start), so
      // the first keystroke has nothing to write either.
      let written = persisted(state);
      let writtenQueue = state.queue;
      let uploadTimer = null;
      let applyingRemote = false;
      const uploadShared = () => {
        if (typeof fetch !== 'function') return;
        const shared = state.threads.filter(isSharedThread);
        if (!shared.length) return;
        const threads = shared.map((thread) => ({
          key: thread.key,
          sessionId: thread.sessionId || null,
          title: thread.title || '',
          updatedAt: thread.updatedAt || Date.now(),
          feishu: thread.feishu || null,
          messages: (thread.messages || []).map((message) => ({
            id: message.id,
            role: message.role === 'assistant' ? 'assistant' : 'user',
            text: typeof message.text === 'string' ? message.text : '',
            origin: message.origin || 'desktop',
            ts: message.ts || message.startedAt || Date.now(),
            done: message.done === true,
            ...(message.error ? { error: String(message.error).slice(0, 2000) } : {}),
            ...(message.replyIssue && typeof message.replyIssue === 'object' ? { replyIssue: message.replyIssue } : {}),
            ...(Array.isArray(message.tools) && message.tools.length ? { tools: message.tools.slice(-24) } : {}),
            ...(typeof message.thinking === 'string' && message.thinking ? { thinking: message.thinking.slice(-8000) } : {}),
            ...(Array.isArray(message.artifacts) && message.artifacts.length ? { artifacts: message.artifacts.slice(0, 12) } : {}),
            ...(message.startedAt ? { startedAt: message.startedAt } : {}),
            ...(message.endedAt ? { endedAt: message.endedAt } : {}),
          })),
        }));
        fetch('/dsh-ai-panel/shared-threads', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ cli, threads }),
        }).catch(() => { /* 宿主暂时不在：下次本地改动会再同步 */ });
      };
      const scheduleUpload = () => {
        if (uploadTimer) clearTimeout(uploadTimer);
        uploadTimer = setTimeout(() => { uploadTimer = null; uploadShared(); }, 500);
        if (typeof uploadTimer.unref === 'function') uploadTimer.unref();
      };
      const commit = () => {
        snapshot = derive(state);
        const next = persisted(state);
        if (state.queue !== writtenQueue) {
          writtenQueue = state.queue;
          try { window.localStorage.setItem(QUEUE_KEY, JSON.stringify(state.queue)); } catch { /* storage full or blocked */ }
        }
        const unchanged = written
          && written.threads === next.threads
          && written.activeKey === next.activeKey
          && written.model === next.model
          && written.permission === next.permission
          && written.thinking === next.thinking
          && written.queue === next.queue;
        if (!unchanged) {
          written = next;
          try {
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
              threads: state.threads.map(({ key, sessionId, title, updatedAt, messages, origin, feishu }) => ({
                key, sessionId, title, updatedAt, messages,
                ...(origin ? { origin } : {}),
                ...(feishu ? { feishu } : {}),
              })),
              activeKey: state.activeKey,
              model: state.model,
              permission: state.permission,
              thinking: state.thinking,
              queue: state.queue,
            }));
          } catch {
            // A full or blocked storage only costs history, never the panel.
          }
        }
        if (!applyingRemote && state.threads.some(isSharedThread)) scheduleUpload();
        for (const listener of listeners) listener();
      };
      const api = {
        get: () => snapshot,
        set: (patch) => {
          state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
          commit();
        },
        /** Replace the open conversation from `fn(thread) -> thread`. */
        patchThread: (fn) => {
          state = {
            ...state,
            threads: state.threads.map((thread) => (thread.key === state.activeKey
              ? { ...fn(thread), updatedAt: Date.now() } : thread)),
          };
          commit();
        },
        startThread: () => {
          const thread = newThreadFor(cli);
          state = { ...state, threads: [thread, ...state.threads].slice(0, MAX_THREADS), activeKey: thread.key };
          commit();
        },
        addThread: (thread) => {
          state = { ...state, threads: [thread, ...state.threads].slice(0, MAX_THREADS), activeKey: thread.key };
          commit();
        },
        openThread: (key) => {
          state = { ...state, activeKey: key };
          commit();
        },
        /** Drop one conversation; the panel always keeps at least one open. */
        removeThread: (key) => {
          const left = state.threads.filter((thread) => thread.key !== key);
          if (left.length === 0) {
            const thread = newThreadFor(cli);
            state = { ...state, threads: [thread], activeKey: thread.key };
          } else {
            state = {
              ...state,
              threads: left,
              activeKey: state.activeKey === key ? left[0].key : state.activeKey,
            };
          }
          commit();
        },
        /**
         * 合并服务端共享线程（飞书写的消息、电脑端另一页写过的消息）。
         * 服务端消息按 id 去重；电脑端自己已有的 desktop 消息保留更丰富的本地 UI 元数据。
         * 只改 state、不触发再上传（applyingRemote 防回环）。
         */
        syncSharedThreads: (remotes) => {
          if (!Array.isArray(remotes) || !remotes.length) return false;
          let next = [...state.threads];
          let changed = false;
          for (const remote of remotes) {
            if (!remote || typeof remote.key !== 'string') continue;
            const incoming = hydrateSharedThread(remote);
            const index = next.findIndex((thread) => thread.key === incoming.key);
            if (index < 0) {
              next = [incoming, ...next];
              changed = true;
              continue;
            }
            const local = next[index];
            const localById = new Map((local.messages || []).filter((message) => message.id).map((message) => [message.id, message]));
            const ordered = incoming.messages.map((serverMessage) => {
              const localMessage = localById.get(serverMessage.id);
              if (localMessage && (localMessage.origin || 'desktop') !== 'feishu') return localMessage;
              return serverMessage;
            });
            const serverIds = new Set(incoming.messages.map((message) => message.id));
            const localOnly = (local.messages || []).filter((message) => message.id && !serverIds.has(message.id));
            const messages = [...ordered, ...localOnly];
            const sessionId = local.sessionId || incoming.sessionId || null;
            const title = incoming.title || local.title;
            const updatedAt = Math.max(local.updatedAt || 0, incoming.updatedAt || 0);
            if (JSON.stringify(messages) !== JSON.stringify(local.messages) || sessionId !== local.sessionId
              || title !== local.title || local.origin !== 'feishu') {
              next[index] = {
                ...local, sessionId, title, updatedAt, origin: 'feishu',
                feishu: incoming.feishu || local.feishu || null, messages,
              };
              changed = true;
            }
          }
          if (changed) {
            applyingRemote = true;
            state = { ...state, threads: next };
            try { commit(); } finally { applyingRemote = false; }
          }
          return changed;
        },
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        /**
         * 另一个标签页改了待发队列：只有本地空闲（没有正在跑的这一轮）时才采纳它。
         * 只同步 queue，不动本页的对话内容；不写主键，避免回环覆盖别人的实时输出。
         */
        adoptSharedQueue: (items) => {
          if (state.busy) return false;
          const clean = (Array.isArray(items) ? items : [])
            .filter((item) => item && typeof item.text === 'string').slice(-20);
          if (JSON.stringify(clean) === JSON.stringify(state.queue)) return false;
          writtenQueue = clean;
          written = { ...written, queue: clean };
          state = { ...state, queue: clean };
          snapshot = derive(state);
          for (const listener of listeners) listener();
          return true;
        },
      };
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('storage', (event) => {
          if (event.key !== QUEUE_KEY || !event.newValue) return;
          try { api.adoptSharedQueue(JSON.parse(event.newValue)); } catch { /* ignore malformed */ }
        });
      }
      return api;
    }

    const STORES = {
  claude: createConversationStore('claude'),
  codex: createConversationStore('codex'),
  hermes: createConversationStore('hermes'),
  pi: createConversationStore('pi'),
  openclaw: createConversationStore('openclaw'),
  opencode: createConversationStore('opencode'),
  mcode: createConversationStore('mcode'),
  kimi: createConversationStore('kimi'),
};

    // ── 内置飞书：电脑端与服务端共享线程同步 ─────────────────────────────
    // 服务端是共享线程的合并点：飞书来的消息与回复由服务端写入；电脑端在本线程里
    // 新发的消息由 store.commit 自动上传。这里定时把服务端新增的飞书消息拉进本地。
    const FEISHU_CLIENT_SEATS = ['claude', 'codex', 'pi', 'opencode', 'mcode'];
    let sharedPollBusy = false;
    const pollSharedThreads = async () => {
      if (sharedPollBusy || typeof fetch !== 'function') return;
      if (typeof document !== 'undefined' && document.hidden) return;
      sharedPollBusy = true;
      try {
        await Promise.all(FEISHU_CLIENT_SEATS.map(async (seat) => {
          try {
            const response = await fetch(`/dsh-ai-panel/shared-threads?cli=${encodeURIComponent(seat)}`);
            if (!response.ok) return;
            const data = await response.json();
            if (data && data.ok && Array.isArray(data.threads) && data.threads.length) {
              STORES[seat].syncSharedThreads(data.threads);
            }
          } catch { /* 宿主暂时不可达：下一轮再试 */ }
        }));
      } finally {
        sharedPollBusy = false;
      }
    };
    if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch === 'function') {
      setTimeout(() => { void pollSharedThreads(); }, 600);
      setInterval(() => { void pollSharedThreads(); }, 2500);
    }

    /**
     * ★ 全局样式（不跟面板走）。
     *
     * PANEL_CSS 是作为 <style> 元素渲染在**面板组件内部**的 ⇒ 面板不在（比如你点回
     * 主对话）它整份就跟着消失。而侧栏图标上的状态点、以及「谁在飞」浮标都活在面板
     * 之外 —— 一旦样式没了，它们就退化成没定位、没颜色的空 span，等于隐形
     * （这正是「点开某个面板/切到主对话就看不到谁在干活」的最后一块拼图：
     *  遥测里 .ap-side 的 computed display 是 `block` 而不是 `inline-flex`，
     *  说明当时应用的并不是我们这份 CSS）。
     *
     * 所以：凡是画在面板之外的东西，它的样式一律提到这里，注入到 document.head
     * 且只注入一次，跟面板的挂载/卸载无关。
     */
    const GLOBAL_CSS = `
/* 派塔台的取色来自品牌图标：暖橙 > 是唯一的行动/焦点强调色，薄荷绿 _ 只做「进行中 / 就绪」状态灯。 */
.ap-panel,.ap-effort-pop,.ap-plus,.ap-hud,.ap-art-lb,.ap-hub{--ap-accent:#d99a6c;--ap-accent-soft:rgba(217,154,108,.12);--ap-accent-line:rgba(217,154,108,.45);--ap-accent-ring:rgba(217,154,108,.28);--ap-ok:#7ee0c6;--ap-font:"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans SC","Hiragino Sans GB","Source Han Sans SC",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.ap-panel,.ap-effort-pop,.ap-plus,.ap-hud,.ap-art-lb,.ap-hub{--ap-accent:#a85a24;--ap-accent-hover:#8f4a1c;--ap-on-accent:#ffffff;--ap-accent-soft:rgba(168,90,36,.10);--ap-accent-line:rgba(168,90,36,.42);--ap-accent-ring:rgba(168,90,36,.24);--ap-ok:#0a7a64;--ap-good:#15803d;--ap-err:#c81e1e;--ap-warn:#b45309;--ap-warn-strong:#92400e;--ap-bad:#e11d48;--ap-bad-soft:#be123c;--ap-info:#1d4ed8;--ap-info-strong:#1e3a8a;--ap-info-chip:#1e40af;--ap-diff-add:#166534;--ap-diff-del:#b91c1c;--ap-alert-err-text:#9f1239;--ap-alert-err-bg:rgba(190,18,60,.07);--ap-alert-warn-text:#92400e;--ap-alert-warn-bg:rgba(180,83,9,.08);--ap-openui-err-bg:rgba(190,18,60,.08);--hb-slate-rgb:15,23,42;--dsw-text-primary:var(--dsw-alias-label-primary,#e2e8f0);--dsw-text-secondary:var(--dsw-alias-label-secondary,#94a3b8);--dsw-text-muted:var(--dsw-alias-label-tertiary,#64748b);--dsw-border:var(--dsw-alias-border-l2,rgba(127,127,127,.26));--dsw-bg-surface:var(--dsw-alias-card-fill,#151b23);--dsw-bg:var(--dsw-alias-bg-base,#0b1020);--dsw-bg-input:var(--dsw-specific-input-major,rgba(127,127,127,.08))}
body[data-ds-dark-theme] .ap-panel,body[data-ds-dark-theme] .ap-effort-pop,body[data-ds-dark-theme] .ap-plus,body[data-ds-dark-theme] .ap-hud,body[data-ds-dark-theme] .ap-art-lb,body[data-ds-dark-theme] .ap-hub{--ap-accent:#d99a6c;--ap-accent-hover:#e7ae84;--ap-on-accent:#1b130c;--ap-accent-soft:rgba(217,154,108,.12);--ap-accent-line:rgba(217,154,108,.45);--ap-accent-ring:rgba(217,154,108,.28);--ap-ok:#7ee0c6;--ap-good:#4ade80;--ap-err:#f87171;--ap-warn:#fbbf24;--ap-warn-strong:#fcd34d;--ap-bad:#fb7185;--ap-bad-soft:#fda4af;--ap-info:#60a5fa;--ap-info-strong:#93c5fd;--ap-info-chip:#bfdbfe;--ap-diff-add:#86efac;--ap-diff-del:#fca5a5;--ap-alert-err-text:#fecdd3;--ap-alert-err-bg:rgba(136,19,55,.22);--ap-alert-warn-text:#fde68a;--ap-alert-warn-bg:rgba(120,53,15,.20);--ap-openui-err-bg:rgba(122,42,51,.25);--hb-slate-rgb:148,163,184}
body:not([data-ds-dark-theme]) .ap-hub .hb-usage-tokens,body:not([data-ds-dark-theme]) .ap-hub .hb-cell-ico{color:color-mix(in srgb,rgb(var(--hb-rgb,148,163,184)) 55%,#111827)}
.ap-side{position:relative;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px}
.ap-side-ring{position:absolute;right:-1px;top:-1px;width:7px;height:7px;border-radius:50%;background:var(--ap-ok,var(--dsw-alias-state-success-primary,#7ee0c6));border:1px solid rgba(0,0,0,.55);pointer-events:none}
.ap-side-float{position:fixed;z-index:2147483000;width:14px;height:14px;border-radius:50%;border:1.8px solid transparent;border-top-color:var(--dsw-alias-label-secondary,#94a3b8);border-right-color:rgba(148,163,184,.45);animation:ap-spin .85s linear infinite;pointer-events:none}
.ap-hud{position:fixed;left:50%;transform:translateX(-50%);top:8px;z-index:2147482000;display:none;flex-direction:column;gap:4px;align-items:center;pointer-events:none}
.ap-hud-chip{display:flex;align-items:center;gap:8px;padding:5px 12px;border-radius:8px;font-family:var(--ap-font);font-size:12px;line-height:1.2;color:var(--dsw-text-secondary,#94a3b8);background:var(--dsw-bg-surface,#151b23);border:1px solid var(--dsw-border,rgba(127,127,127,.28));box-shadow:0 4px 12px rgba(0,0,0,.28)}
.ap-hud-dot{width:6px;height:6px;border-radius:50%;background:var(--ap-ok,#7ee0c6)}
.ap-hud-chip b{font-weight:500;color:var(--dsw-text-primary,#e2e8f0)}
.ap-hud-time{opacity:.7;font-variant-numeric:tabular-nums}
@keyframes ap-spin{to{transform:rotate(360deg)}}
/* 产物灯箱：挂在 document.body 上（面板之外），所以样式必须在这里。
   ★ 2026-12-26 用户反馈：原先 inset:0 会画到 Electron 标题栏下面，预览栏最右的「关闭」
     正好叠在 DSH 原生窗口右上角的关闭按钮下，误点就把整个 DSH 关了。浮层必须从标题栏
     安全区下方开始：优先用 Electron 的 titlebar-area-height，浏览器里退回 48px。
     标题栏仍归 DSH，预览的关闭按钮要完整露在内容区内，并明确写「关闭预览」。 */
.ap-art-lb{position:fixed;left:0;right:0;bottom:0;top:48px;top:max(48px,env(titlebar-area-height,0px));z-index:2147483600;display:flex;flex-direction:column;background:rgba(0,0,0,.88);box-shadow:0 -1px 0 rgba(148,163,184,.22),0 -16px 40px rgba(0,0,0,.35)}
.ap-art-lb-bar{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:8px 12px;color:#e2e8f0;font-size:12px;background:rgba(0,0,0,.55)}
.ap-art-lb-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.ap-art-lb-btn{flex:0 0 auto;border:1px solid rgba(255,255,255,.3);border-radius:7px;background:none;color:#e2e8f0;font:inherit;font-size:12px;line-height:1;padding:6px 9px;cursor:pointer;text-decoration:none}
.ap-art-lb-btn:hover{background:rgba(255,255,255,.16)}
.ap-art-lb-btn.is-close{border-color:rgba(226,232,240,.5);background:rgba(226,232,240,.12);color:#f8fafc;font-weight:500;padding:6px 12px}
.ap-art-lb-btn.is-close:hover{background:rgba(226,232,240,.22);border-color:rgba(226,232,240,.8)}
.ap-art-lb-zoom{flex:0 0 auto;min-width:46px;text-align:center;font-variant-numeric:tabular-nums;opacity:.8}
.ap-art-lb-scroll{flex:1 1 auto;min-height:0;overflow:auto;display:flex;align-items:flex-start;justify-content:center;padding:12px;box-sizing:border-box}
.ap-art-lb-img{display:block;height:auto;cursor:zoom-out;background:rgba(255,255,255,.04)}
/* 「＋」菜单：挂在 document.body 上（面板之外），所以样式必须在这里 */
.ap-plus{position:fixed;z-index:2147483500;width:300px;max-width:calc(100vw - 16px);max-height:min(70vh,520px);overflow:auto;box-sizing:border-box;padding:6px;border:1px solid var(--dsw-border,rgba(127,127,127,.3));border-radius:12px;background:var(--dsw-bg-surface,#151b23);box-shadow:0 12px 32px rgba(0,0,0,.38);color:var(--dsw-text-primary,#e2e8f0);font-size:13.5px}
.ap-plus-sec{padding:7px 10px 4px;font-size:11px;letter-spacing:normal;color:var(--dsw-text-muted,#64748b)}
.ap-plus-row{display:flex;align-items:center;gap:10px;width:100%;padding:7px 10px;border:none;border-radius:8px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.ap-plus-row:hover:not(:disabled),.ap-plus-row.is-on{background:rgba(127,127,127,.16)}
.ap-plus-row:disabled{opacity:.42;cursor:default}
.ap-plus-ico{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;color:var(--dsw-text-secondary,#94a3b8)}
.ap-plus-row:hover:not(:disabled) .ap-plus-ico,.ap-plus-row.is-on .ap-plus-ico{color:var(--dsw-text-primary,#e2e8f0)}
.ap-plus-text{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px}
.ap-plus-name{line-height:1.3}
.ap-plus-hint{font-size:11px;line-height:1.35;color:var(--dsw-text-muted,#64748b)}
/* ★ 2026-12-29：思维模式参考 OpenClaw WebUI 的 effort slider：按钮紧跟模型下拉，点开后在 body 上浮出强度滑杆。 */
.ap-effort-trigger{flex:0 0 auto;display:inline-flex;align-items:center;gap:4px;height:26px;box-sizing:border-box;padding:0 8px;border-radius:8px;border:1px solid var(--dsw-border,rgba(127,127,127,.3));background:var(--dsw-specific-input-major,rgba(127,127,127,.08));color:var(--dsw-text-primary,#e2e8f0);font:inherit;font-size:12px;line-height:1;white-space:nowrap;cursor:pointer;transition:border-color .15s ease,background-color .15s ease}
.ap-effort-trigger:hover{border-color:var(--ap-accent-line);background:var(--ap-accent-soft)}
.ap-effort-trigger:focus-visible{outline:none;border-color:var(--ap-accent);box-shadow:0 0 0 2px var(--ap-accent-ring)}
.ap-effort-trigger.is-open{border-color:var(--ap-accent-line);background:var(--ap-accent-soft)}
.ap-effort-gauge{flex:0 0 auto;width:14px;height:14px;color:var(--dsw-text-muted,#64748b);transition:color .15s ease}
.ap-effort-trigger.is-set .ap-effort-gauge,.ap-effort-trigger.is-open .ap-effort-gauge{color:var(--ap-accent)}
.ap-effort-trigger-key{color:var(--dsw-text-muted,#64748b)}
.ap-effort-trigger-val{font-weight:500}
.ap-effort-trigger-caret{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:12px;height:12px;color:var(--dsw-text-muted,#64748b);transition:transform .15s ease}
.ap-effort-trigger.is-open .ap-effort-trigger-caret{transform:rotate(180deg)}
/* 强度面板挂在 document.body 上（toBody），所以样式必须写在 GLOBAL_CSS。 */
.ap-effort-pop{position:fixed;z-index:2147483500;width:300px;max-width:calc(100vw - 16px);box-sizing:border-box;padding:12px;border:1px solid var(--dsw-border,rgba(127,127,127,.3));border-radius:12px;background:var(--dsw-bg-surface,#151b23);box-shadow:0 12px 32px rgba(0,0,0,.38);color:var(--dsw-text-primary,#e2e8f0);font-family:var(--ap-font);font-size:12px;display:flex;flex-direction:column;gap:8px}
.ap-effort-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;padding:0 2px}
.ap-effort-title{font-size:11px;letter-spacing:normal;color:var(--dsw-text-muted,#64748b);white-space:nowrap}
.ap-effort-value{font-size:12px;font-weight:500;color:var(--dsw-text-primary,#e2e8f0);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ap-effort-value.is-preview{color:var(--ap-accent)}
.ap-effort-slider{position:relative;height:28px;display:flex;align-items:center}
.ap-effort-track{position:absolute;left:11px;right:11px;top:6px;bottom:6px;border-radius:999px;background:rgba(127,127,127,.18);overflow:hidden;pointer-events:none}
.ap-effort-fill{position:absolute;inset:0;border-radius:999px;background:var(--ap-accent);clip-path:inset(0 calc((1 - var(--ap-effort-fill,0)) * 100%) 0 0);transition:clip-path .08s linear}
.ap-effort-dots{position:absolute;left:9.5px;right:9.5px;top:0;bottom:0;display:flex;align-items:center;justify-content:space-between;pointer-events:none}
.ap-effort-dot{width:3px;height:3px;border-radius:50%;background:rgba(148,163,184,.55);transition:background .12s ease,transform .12s ease}
.ap-effort-dot.is-on{background:#ffffff;opacity:.92}
.ap-effort-slider.is-dragging .ap-effort-dot.is-on{transform:scale(1.35)}
.ap-effort-range{-webkit-appearance:none;appearance:none;position:relative;z-index:1;width:100%;height:28px;margin:0;padding:0;border:none;border-radius:999px;background:transparent;cursor:pointer;outline:none}
.ap-effort-range:focus-visible{outline:none}
.ap-effort-range::-webkit-slider-runnable-track{height:28px;background:transparent;border:0}
.ap-effort-range::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:22px;height:22px;margin-top:3px;border-radius:50%;border:1px solid rgba(15,23,42,.18);background:#ffffff;box-shadow:0 1px 4px rgba(0,0,0,.45)}
.ap-effort-range:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 3px var(--ap-accent-ring),0 1px 4px rgba(0,0,0,.45)}
.ap-effort-range::-moz-range-track{height:28px;background:transparent;border:0}
.ap-effort-range::-moz-range-progress{background:transparent}
.ap-effort-range::-moz-range-thumb{width:22px;height:22px;box-sizing:border-box;border-radius:50%;border:1px solid rgba(15,23,42,.18);background:#ffffff;box-shadow:0 1px 4px rgba(0,0,0,.45)}
.ap-effort-range:focus-visible::-moz-range-thumb{box-shadow:0 0 0 3px var(--ap-accent-ring),0 1px 4px rgba(0,0,0,.45)}
.ap-effort-hint{font-size:11px;line-height:1.4;color:var(--dsw-text-muted,#64748b);padding:0 2px}
`;

    /**
     * 把 GLOBAL_CSS 注入 head，只注入一次。插件被卸载时宿主会连同 style 一起清掉，
     * 所以 apply() 每次都会调一遍（有 id 就跳过）。
     */
    function ensureGlobalCss() {
      if (typeof document === 'undefined' || !document.head) return
      let tag = document.getElementById('dsh-ai-panel-global-css')
      if (!tag) {
        tag = document.createElement('style')
        tag.id = 'dsh-ai-panel-global-css'
        document.head.appendChild(tag)
      }
      if (tag.textContent !== GLOBAL_CSS) tag.textContent = GLOBAL_CSS
    }

    /** 交付产物卡片的样式（跟着面板一起挂载 / 卸载）。 */
    const ARTIFACT_CSS = `
/* 2026-12-17 晚重做（照宿主 dsh-client-ui-deliverables 的 PresentedFileCard / ChangedFiles）：
   交付物 = 60px 高的卡片 —— 左边 40×40 类型图标块，中间两行字（13px/500 文件名 + 10px 类型·大小），
   右边幽灵图标按钮（下载 / 用系统程序打开）。整卡可点；悬停底色 card-fill-hover、副标题换成「点击查看」。
   圆角/颜色/字体全走宿主 --dsw-alias-* / --dsw-radius-* token（深色值写在括号里兜底）。
   视觉层次借鉴 cc-switch 的卡片：带类型色的图标块 + 粗标题 + 轻副标题，不再是 mono 文件名 + 三个描边按钮。 */
.ap-art-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:10px;margin:8px 0 2px;min-width:0}
.ap-art{display:flex;flex-direction:column;min-width:0;box-sizing:border-box;overflow:hidden;border:.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18));border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-alias-card-fill,#212123);color:var(--dsw-alias-label-primary,#f2f3f5);transition:background-color .12s ease,border-color .12s ease}
.ap-art.is-wide{grid-column:1/-1}
.ap-art.is-click{cursor:pointer}
.ap-art.is-click:hover{background:var(--dsw-alias-card-fill-hover,#292929)}
.ap-art.is-click:focus-visible{outline:none;box-shadow:inset 0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4d93f8))}
.ap-art-head{display:flex;align-items:center;gap:10px;min-width:0;height:60px;padding:8px 10px;box-sizing:border-box}
.ap-art-tile{flex:0 0 auto;display:grid;place-items:center;width:40px;height:40px;box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.16));border-radius:10px;background:var(--dsw-alias-card-tile-fill,rgba(127,127,127,.08));background:color-mix(in srgb,currentColor 10%,var(--dsw-alias-card-tile-fill,rgba(127,127,127,.08)));color:#5b9cf8}
.ap-art-tile svg{display:block;width:20px;height:20px}
.ap-art-tile.is-code{color:#9b8cfa}
.ap-art-tile.is-doc{color:#5b9cf8}
.ap-art-tile.is-sheet{color:#3fc57a}
.ap-art-tile.is-slides{color:#f2994a}
.ap-art-tile.is-pdf{color:#f26d6d}
.ap-art-tile.is-html{color:#e8a33d}
.ap-art-tile.is-image{color:#e879a5}
.ap-art-tile.is-video{color:#b18cff}
.ap-art-tile.is-audio{color:#38c6b4}
.ap-art-tile.is-archive{color:#e5b04a}
.ap-art-info{display:flex;flex:1 1 auto;flex-direction:column;justify-content:center;gap:2px;min-width:0}
.ap-art-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--dsw-font-family,inherit);font-size:13.5px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary,#f2f3f5)}
.ap-art-desc{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--dsw-font-family,inherit);font-size:11px;font-weight:400;line-height:16px;color:var(--dsw-alias-label-tertiary,#a2a4a6);font-variant-numeric:tabular-nums}
.ap-art-desc-b{display:none}
.ap-art.is-click:hover .ap-art-desc-a{display:none}
.ap-art.is-click:hover .ap-art-desc-b{display:inline;color:var(--dsw-alias-label-secondary,#c9ccd1)}
@media (hover:none){.ap-art.is-click .ap-art-desc-a{display:none}.ap-art.is-click .ap-art-desc-b{display:inline}}
.ap-art-actions{display:inline-flex;flex:none;align-items:center;gap:2px}
.ap-art-ico{display:inline-grid;place-items:center;width:30px;height:30px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-tertiary,#a2a4a6);font:inherit;line-height:0;text-decoration:none;cursor:pointer;opacity:.8;transition:background-color .12s ease,color .12s ease,opacity .12s ease}
.ap-art-ico svg{display:block;width:16px;height:16px}
.ap-art:hover .ap-art-ico{opacity:1}
.ap-art-ico:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.08));color:var(--dsw-alias-label-primary,#f2f3f5)}
.ap-art-ico:focus-visible{outline:none;box-shadow:inset 0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4d93f8))}
.ap-art-err{flex:0 0 auto;font-size:11px;color:var(--dsw-alias-state-error-primary,#f25a5a)}
.ap-art-body{display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.16);border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.14));max-height:360px;overflow:auto}
.ap-art-img{display:block;max-width:100%;max-height:340px;object-fit:contain;cursor:zoom-in}
.ap-art-video{display:block;max-width:100%;max-height:340px;background:#000}
.ap-art-audio{display:block;width:100%;padding:8px;box-sizing:border-box}
.ap-art-frame{display:block;width:100%;height:420px;border:none;background:#fff}
.ap-art-pre{margin:0;padding:10px 12px;max-height:300px;overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.6;white-space:pre-wrap;word-break:break-all;width:100%;box-sizing:border-box}
.ap-art-more{display:block;width:100%;padding:5px;border:none;border-top:1px solid var(--dsw-border,rgba(127,127,127,.2));background:none;color:var(--ap-tint);font:inherit;font-size:12px;cursor:pointer}
.ap-art-missing{border-style:dashed;background:transparent}
.ap-art-missing .ap-art-tile{opacity:.55}
.ap-art-missing .ap-art-name{color:var(--dsw-alias-label-secondary,#b6b9be)}
.ap-art-desc-missing{color:var(--dsw-alias-state-error-primary,#f25a5a)}
.ap-art-view-body{flex:1 1 auto;min-height:0;overflow:auto;display:flex;align-items:flex-start;justify-content:center;padding:12px;box-sizing:border-box}
.ap-art-view-pre{margin:0;width:100%;max-width:1100px;white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.65;color:#e2e8f0;background:rgba(255,255,255,.05);border-radius:10px;padding:14px 16px;box-sizing:border-box}
.ap-art-view-frame{display:block;width:100%;max-width:1200px;height:100%;min-height:60vh;border:none;border-radius:10px;background:#fff}
.ap-art-view-img{display:block;max-width:100%;max-height:100%;object-fit:contain}
.ap-art-view-video{max-width:100%;max-height:100%;background:#000}
.ap-art-view-audio{width:100%;max-width:700px}
.ap-art-view-note{padding:24px;color:#cbd5e1;font-size:13.5px}
.ap-art-view-err{flex:0 0 auto;padding:8px 14px;color:#fecaca;font-size:12px}
.ap-art-drawer-head{padding:4px 0 8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#a2a4a6)}
/* 本轮产物（交付物卡片）：这一轮新写/改过的文件，点卡片即看。标题 = 「本轮产物 [2]  ……  点卡片即可查看」。 */
.ap-turn-arts{margin:12px 0 2px;min-width:0}
.ap-turn-arts-head{display:flex;align-items:center;gap:6px;padding:0 2px 6px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#a2a4a6)}
.ap-turn-arts-title{color:var(--dsw-alias-label-secondary,#c9ccd1);font-weight:500}
.ap-turn-arts-count{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 5px;box-sizing:border-box;border-radius:9px;background:var(--dsw-alias-card-tile-fill,rgba(127,127,127,.14));color:var(--dsw-alias-label-tertiary,#a2a4a6);font-size:11px;line-height:1;font-variant-numeric:tabular-nums}
.ap-turn-arts-tip{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-tertiary,#a2a4a6)}
/* OpenUI 卡片（试点）：同源 iframe 装官方渲染器；高度由画框自己量好回传。 */
.ap-turn.has-openui .ap-col{flex:1 1 auto;width:100%;min-width:0}
/* 2026-12-17 用户「他们太窄了」：助手的 .ap-col 在 flex 行里默认按内容收缩（短回答「好了」只有几十像素宽），
   产物网格跟着缩成一小块。带产物的那一轮让列占满消息列（与宿主交付物卡片同样的整列宽度）。 */
.ap-turn.has-artifacts .ap-col{flex:1 1 auto;width:100%;min-width:0}
.ap-openui{width:100%;margin:8px 0 2px;min-width:0}
.ap-openui-frame{display:block;width:100%;min-height:64px;border:none;border-radius:12px;background:transparent;overflow:hidden}
.ap-openui-note{margin-top:6px;font-size:12px;color:var(--dsw-text-muted,#64748b)}
.ap-openui-err{margin-bottom:6px;padding:8px 10px;border:1px solid rgba(255,120,140,.4);border-radius:9px;background:var(--ap-openui-err-bg,rgba(122,42,51,.25));color:var(--ap-alert-err-text,#ffd7dc);font-size:12px;white-space:pre-wrap;word-break:break-word}
`;

    /** Panel styling. Rendered as a <style> element, so it leaves with the panel. */
    const PANEL_CSS = ARTIFACT_CSS + `
.ap-panel{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;height:100%;overflow:hidden;font-family:var(--ap-font);font-size:13.5px;color:var(--dsw-text-primary,#e2e8f0)}
.ap-head{position:relative;display:flex;align-items:center;gap:8px;padding:12px 16px;flex:0 0 auto;border-bottom:1px solid var(--dsw-border,rgba(127,127,127,.22))}
.ap-icon{width:22px;height:22px;border-radius:6px;object-fit:contain;flex:0 0 auto}
.ap-title{font-weight:700;font-size:15px;letter-spacing:normal}
.ap-statusline{display:flex;gap:4px 12px;align-items:center;justify-content:center;flex-wrap:wrap;width:calc(100% - 80px);max-width:calc(var(--ap-content,912px) - 80px);margin:0 auto 12px;padding:0;box-sizing:border-box;font-family:var(--ap-font);font-size:11px;font-variant-numeric:tabular-nums;color:var(--dsw-text-muted,#64748b)}
.ap-status{font-size:12px;color:var(--dsw-text-secondary,#94a3b8)}
.ap-ver{font-size:11px;color:var(--dsw-text-muted,#64748b);font-family:ui-monospace,monospace;opacity:.8}
/* The console's own name: small and quiet, it is a signature, not a heading. */
.ap-brandmark{display:inline-flex;align-items:center;gap:5px;flex:0 0 auto}
.ap-brandmark-logo{display:block;width:20px;height:20px;flex:0 0 auto}
.ap-brand{flex:0 0 auto;font-size:12px;font-weight:500;letter-spacing:normal;color:var(--dsw-text-secondary,#94a3b8)}
/* 体检：把「为什么这个 agent 用不了」说清楚，而不是甩一段报错。
   ★ 它是盖在对话上的一层浮层（.ap-body-wrap 是 relative），不是行内的一个
   flex 兄弟 —— 早先那样写会把它塞进横向 flex 里，直接把对话挤成一条窄栏。 */
.ap-health{position:absolute;top:6px;left:0;right:0;margin:0 auto;z-index:6;width:calc(100% - 80px);max-width:calc(var(--ap-content,912px) - 80px);box-sizing:border-box;padding:8px 10px;border:1px solid var(--dsw-border,rgba(127,127,127,.3));border-radius:10px;background:var(--dsw-bg-surface,#151b23);box-shadow:0 10px 28px rgba(0,0,0,.35);display:flex;flex-direction:column;gap:4px;max-height:60%;overflow:auto}
.ap-health-line{font-size:12px;color:var(--dsw-text-muted,#64748b)}
.ap-health-line.is-bad{color:var(--ap-err,#f87171)}
.ap-health-row{display:flex;align-items:baseline;gap:8px;font-size:12px;line-height:1.7;min-width:0}
.ap-health-dot{flex:0 0 auto;width:7px;height:7px;border-radius:50%;background:var(--dsw-text-muted,#64748b)}
.ap-health-dot.is-ok{background:var(--ap-good,#4ade80)}
.ap-health-dot.is-bad{background:var(--ap-err,#f87171)}
.ap-health-dot.is-warn{background:var(--ap-warn,#fbbf24)}
.ap-health-name{flex:0 0 auto;min-width:74px;color:var(--dsw-text-primary,#e2e8f0)}
.ap-health-ver{flex:0 0 auto;min-width:64px;color:var(--dsw-text-secondary,#94a3b8);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.ap-health-hint{flex:1 1 auto;min-width:0;color:var(--dsw-text-muted,#64748b);word-break:break-word}
.ap-health-bot{flex:0 0 auto;color:var(--dsw-text-muted,#64748b);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}
.ap-health-hint.is-bad{color:var(--ap-err,#f87171)}
.ap-health-mem{flex:0 0 auto;max-width:46%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--dsw-text-secondary,#94a3b8)}
.ap-health-row.is-self{background:rgba(127,127,127,.10);border-radius:6px;padding:0 4px;margin:0 -4px}
/* Chip badge: closed-state signal, so "someone is working / broken" needs no click. */
.ap-chip-dot{display:none;width:6px;height:6px;border-radius:50%;margin-right:5px;vertical-align:middle}
.ap-chip-dot.work{display:inline-block;background:var(--ap-ok,#7ee0c6)}
.ap-chip-dot.bad{display:inline-block;background:var(--ap-err,#f87171)}
.ap-health-dot.is-work{background:var(--ap-ok,#7ee0c6)}
/* L2：自动任务与主动汇报 */
.ap-bots{margin-top:6px;padding-top:6px;border-top:1px solid var(--dsw-border,rgba(127,127,127,.18));display:flex;flex-direction:column;gap:4px}
.ap-bots-head{display:flex;align-items:center;justify-content:space-between;font-size:11px;letter-spacing:normal;color:var(--dsw-text-muted,#64748b)}
.ap-bot-row{display:flex;align-items:baseline;gap:8px;font-size:12px;min-width:0}
.ap-bot-actions{margin-left:auto;display:flex;gap:6px;flex:0 0 auto}
.ap-bot-inbox{margin-top:4px;display:flex;flex-direction:column;gap:2px}
/* L3：角色与记忆的编辑块 */
.ap-persona{margin-top:6px;padding-top:6px;border-top:1px solid var(--dsw-border,rgba(127,127,127,.18));display:flex;flex-direction:column;gap:5px}
.ap-persona-text{width:100%;box-sizing:border-box;resize:vertical;font:inherit;font-size:12px;line-height:1.6;color:var(--dsw-text-primary,#e2e8f0);background:var(--dsw-specific-input-major,rgba(127,127,127,.10));border:1px solid var(--dsw-border,rgba(127,127,127,.26));border-radius:8px;padding:6px 8px;outline:none}
.ap-persona-text:focus{border-color:var(--ap-tint-line,rgba(127,127,127,.5))}
/* 主动汇报：它是它自己跑出来的，标一下，免得被误读成你问出来的。 */
.ap-proactive{display:inline-block;margin:0 0 8px;padding:0 6px;border-radius:4px;border:1px solid var(--dsw-border,rgba(127,127,127,.28));color:var(--dsw-text-secondary,#94a3b8);font-size:11px;letter-spacing:normal}
.ap-actions{margin-left:auto;display:flex;align-items:center;gap:4px;position:relative}
.ap-chip{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 10px;box-sizing:border-box;border-radius:8px;border:1px solid var(--dsw-border,rgba(127,127,127,.3));background:transparent;color:inherit;font:inherit;font-size:12px;line-height:1;white-space:nowrap;cursor:pointer;transition:background-color .15s ease,border-color .15s ease}
.ap-chip:hover{background:rgba(127,127,127,.12);border-color:rgba(127,127,127,.42)}
.ap-chip.is-on{background:rgba(127,127,127,.16);border-color:rgba(127,127,127,.45)}
.ap-chip.is-primary{background:var(--ap-accent);border-color:var(--ap-accent);color:var(--ap-on-accent,#1b130c);font-weight:700}
.ap-chip.is-primary:hover{background:var(--ap-accent-hover,#e7ae84);border-color:var(--ap-accent-hover,#e7ae84)}
.ap-chip:disabled{opacity:.45;cursor:default}
.ap-chip:focus-visible{outline:2px solid var(--ap-accent-line);outline-offset:1px}
.ap-chip-more{width:26px;padding:0;justify-content:center}
.ap-menu{position:absolute;right:0;top:calc(100% + 6px);z-index:30;min-width:152px;padding:4px;border:1px solid var(--dsw-border,rgba(127,127,127,.3));border-radius:10px;background:var(--dsw-bg-surface,#151b23);box-shadow:0 10px 24px rgba(0,0,0,.35);display:flex;flex-direction:column;gap:2px}
.ap-menu-item{display:flex;align-items:center;gap:8px;width:100%;height:30px;padding:0 8px;box-sizing:border-box;border:none;border-radius:6px;background:none;color:var(--dsw-text-primary,#e2e8f0);font:inherit;font-size:12px;text-align:left;cursor:pointer;white-space:nowrap}
.ap-menu-item:hover{background:rgba(127,127,127,.14)}
.ap-menu-item.is-on{color:var(--ap-accent)}
.ap-drawer{flex:0 0 auto;max-height:44%;overflow:auto;padding:6px 0 10px;border-bottom:1px solid var(--dsw-border,rgba(127,127,127,.22));background:rgba(127,127,127,.05)}
.ap-body-wrap{flex:1 1 0;min-height:0;position:relative;display:flex;overflow:hidden}
.ap-body{flex:1 1 0;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:22px 0;display:flex;flex-direction:column;gap:16px;overflow-anchor:none}
/* One readable column, like the host's chat. Every row of the transcript AND the
   composer below it use this exact same box (same width formula, same 16px
   side gutters, both centred in the same left column), so the message column and
   the input card can never drift apart whatever the rail or the window does. */
.ap-body > .ap-turn{width:calc(100% - 80px);max-width:calc(var(--ap-content,912px) - 80px);margin:0 auto;padding:0;box-sizing:border-box}
.ap-jump{position:absolute;right:16px;bottom:12px;display:inline-flex;align-items:center;gap:4px;padding:6px 12px;border-radius:8px;border:1px solid var(--dsw-border,rgba(127,127,127,.3));background:var(--dsw-bg-surface,#151b23);color:var(--dsw-text-primary,#e2e8f0);font-size:12px;font-weight:500;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,.28);z-index:2}
.ap-body::-webkit-scrollbar{width:9px}
.ap-body::-webkit-scrollbar-thumb{background:rgba(127,127,127,.3);border-radius:9px}
.ap-empty{margin:auto;text-align:center;color:var(--dsw-text-muted,#64748b);font-size:13.5px;padding:0 20px;width:100%;max-width:560px;box-sizing:border-box}
.ap-empty-title{font-weight:700;font-size:20px;color:var(--dsw-text-primary,#e2e8f0);margin-bottom:8px}
.ap-empty-good{font-size:13.5px;line-height:1.75;margin-bottom:16px;color:var(--dsw-text-secondary,#94a3b8)}
.ap-ex-list{display:flex;flex-direction:column;gap:8px;align-items:stretch;margin:0 auto 16px}
.ap-ex{font:inherit;font-size:13.5px;line-height:1.6;text-align:left;padding:12px 16px;border-radius:12px;cursor:pointer;border:1px solid var(--dsw-border,rgba(127,127,127,.28));background:rgba(127,127,127,.07);color:var(--dsw-text-primary,#e2e8f0)}
.ap-ex:hover{background:rgba(127,127,127,.15);border-color:var(--ap-tint-line,rgba(127,127,127,.5))}
.ap-empty-tip{font-size:12px;color:var(--dsw-text-muted,#64748b)}
/* 报错气泡：人话结论 + 建议，原始报错折叠 */
.ap-err-title{font-weight:700}
.ap-err-fix{margin-top:3px;color:var(--dsw-text-secondary,#94a3b8)}
.ap-err-raw{margin-top:5px}
.ap-err-raw summary{cursor:pointer;font-size:11px;opacity:.8}
.ap-err-raw pre{margin:4px 0 0;max-height:160px;overflow:auto;white-space:pre-wrap;word-break:break-all;font-size:11px;line-height:1.55;opacity:.9}
/* 总览首页：每家各一张卡。上下各一个弹性占位，内容不足时把整块推到中间，
   内容超高时占位塌成 0（不会像 justify-content:center 那样把顶部裁掉）。 */
.ap-home{flex:1 1 0;min-width:0;overflow:auto;padding:28px 28px 34px;display:flex;flex-direction:column;gap:18px}
.ap-home::before,.ap-home::after{content:'';flex:1 1 0;min-height:0}
.ap-home-head{display:flex;align-items:flex-start;gap:16px;width:100%;max-width:1120px;margin:0 auto}
.ap-home-headtext{display:flex;flex-direction:column;gap:6px;min-width:0}
.ap-home-go{margin-left:auto;flex:0 0 auto}
.ap-home-title{font-size:20px;font-weight:500;color:var(--dsw-text-primary,#e2e8f0)}
.ap-home-sub{font-size:13.5px;line-height:1.7;color:var(--dsw-text-secondary,#94a3b8)}
.ap-home-hint{padding:7px 10px;border-radius:8px;font-size:12px;border:1px solid rgba(248,113,113,.4);background:rgba(248,113,113,.1);color:var(--ap-err,#fca5a5);width:100%;max-width:1120px;margin:0 auto;box-sizing:border-box}
.ap-home-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px;width:100%;max-width:1120px;margin:0 auto}
.ap-home-card{display:flex;flex-direction:column;gap:8px;text-align:left;font:inherit;padding:14px 16px;border-radius:12px;cursor:pointer;border:1px solid var(--dsw-border,rgba(127,127,127,.26));background:rgba(127,127,127,.06);color:var(--dsw-text-primary,#e2e8f0)}
.ap-home-card:hover{background:rgba(127,127,127,.13);border-color:var(--ap-tint-line,rgba(127,127,127,.5))}
.ap-home-card.is-self{border-color:var(--ap-tint-line,rgba(127,127,127,.55))}
.ap-home-card.is-off{opacity:.8}
.ap-home-card-top{display:flex;align-items:center;gap:8px}
.ap-home-icon{flex:0 0 auto;width:20px;height:20px;border-radius:5px;object-fit:contain}
.ap-home-name{font-size:15px;font-weight:500}
.ap-home-state{margin-left:auto;font-size:12px;color:var(--dsw-text-muted,#64748b)}
.ap-home-good{font-size:12px;line-height:1.7;color:var(--dsw-text-secondary,#94a3b8)}
.ap-home-bad{font-size:12px;line-height:1.6;color:var(--ap-err,#fca5a5)}
.ap-turn{display:flex}
.ap-col{display:flex;flex-direction:column;gap:4px;min-width:0;max-width:100%}
/* ★ 2026-12-27：用户消息的宽度上限必须放在父列上。把百分比 max-width 直接放在
   自适应内容宽度的气泡上，浏览器会按这个百分比重新约束内容宽度，短句也会提前折行。
   父列上限 92%，气泡 max-width:100% 且保持 width:auto：先按单行自然宽度，
   超过父列才自然折行；仍保留左侧留白。 */
.ap-turn.is-user .ap-col{align-items:flex-end;max-width:92%}
.ap-turn.is-user{justify-content:flex-end}
.ap-bubble{border-radius:12px;padding:8px 12px;font-size:13.5px;line-height:1.68;word-break:break-word;overflow-wrap:anywhere}
.ap-bubble.is-user{background:var(--ap-tint-soft);border:1px solid var(--ap-tint-line);white-space:pre-wrap}
.ap-bubble.is-assistant{max-width:93%;background:var(--dsw-bg-surface,rgba(127,127,127,.06));border:1px solid var(--dsw-border,rgba(127,127,127,.2))}
.ap-act{display:flex;flex-direction:column;gap:6px;margin:0 0 10px}
.ap-act-head{display:flex;align-items:center;gap:8px;width:100%;padding:4px 8px;border:1px solid var(--dsw-border,rgba(127,127,127,.18));border-radius:8px;background:rgba(127,127,127,.07);color:var(--dsw-text-secondary,#94a3b8);font:inherit;font-size:12px;cursor:pointer;text-align:left}
.ap-act-head:hover{background:rgba(127,127,127,.14)}
.ap-act-head.is-open{border-color:var(--ap-tint-line,rgba(127,127,127,.4))}
.ap-act-chevron{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:12px;height:12px;color:var(--dsw-text-muted,#64748b)}
.ap-act-summary{flex:0 0 auto;white-space:nowrap}
.ap-act-live{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-text-muted,#64748b);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}
.ap-act-body{display:flex;flex-direction:column;gap:8px;padding:6px 10px;border-left:1px solid var(--dsw-border,rgba(127,127,127,.2));margin-left:6px}
.ap-act-label{font-size:11px;letter-spacing:normal;color:var(--dsw-text-muted,#64748b);margin-bottom:2px}
.ap-act-think-text{font-size:12px;line-height:1.7;color:var(--dsw-text-secondary,#94a3b8);white-space:pre-wrap;word-break:break-word;max-height:220px;overflow:auto}
.ap-act-tools{display:flex;flex-direction:column;gap:2px}
/* Reasoning: folded by default, readable in one click (its own row, not buried
   inside the tool fold, because "how did it think" is a different question). */
.ap-think-block{margin:0 0 8px}
.ap-think-head{display:flex;align-items:center;gap:8px;padding:2px 0;border:0;background:none;color:var(--dsw-text-muted,#64748b);font:inherit;font-size:12px;cursor:pointer;text-align:left}
.ap-think-head:hover,.ap-think-head.is-open{color:var(--dsw-text-secondary,#94a3b8)}
.ap-think-chevron{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:12px;height:12px;color:var(--dsw-text-muted,#64748b)}
.ap-think-live{opacity:.7}
.ap-think-body{margin:4px 0 2px;padding:8px 10px;border-left:2px solid var(--ap-tint-line,rgba(127,127,127,.4));border-radius:0 8px 8px 0;background:rgba(127,127,127,.06);color:var(--dsw-text-secondary,#94a3b8);font-size:12px;line-height:1.72;white-space:pre-wrap;word-break:break-word;max-height:340px;overflow:auto}
/* Permission gate: the CLI is parked until this card is answered. */
.ap-approval{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;margin:0 0 8px;padding:8px 10px;border:1px solid var(--dsw-border,rgba(127,127,127,.3));border-radius:10px;background:rgba(127,127,127,.08)}
.ap-approval.is-pending{border-color:var(--ap-tint-line,rgba(127,127,127,.5))}
.ap-approval-head{display:flex;align-items:center;gap:6px}
.ap-approval-mark{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;opacity:.9}
 .ap-approval.is-allow .ap-approval-mark,.ap-approval.is-allow_all .ap-approval-mark,.ap-approval.is-auto .ap-approval-mark{color:var(--ap-good,#4ade80)}
.ap-approval.is-deny .ap-approval-mark,.ap-approval.is-timeout .ap-approval-mark{color:var(--ap-err,#f87171)}
.ap-approval-title{font-size:12px;font-weight:700;color:var(--dsw-text-primary,#e2e8f0)}
.ap-approval-detail{flex:1 1 100%;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--dsw-text-secondary,#94a3b8);word-break:break-all}
.ap-approval-state{margin-left:auto;flex:0 0 auto;font-size:11px;color:var(--dsw-text-muted,#64748b)}
.ap-approval-args{flex:1 1 100%;font-size:11px;color:var(--dsw-text-muted,#64748b)}
.ap-approval-args summary{cursor:pointer;outline:none}
.ap-approval-args pre{margin:4px 0 0;max-height:180px;overflow:auto;white-space:pre-wrap;word-break:break-all;font-size:11px;line-height:1.6}
.ap-approval-actions{display:flex;gap:8px;margin-left:auto}
.ap-approval-btn{font:inherit;font-size:12px;height:26px;padding:0 12px;border-radius:8px;cursor:pointer;border:1px solid var(--dsw-border,rgba(127,127,127,.4));background:rgba(127,127,127,.12);color:var(--dsw-text-primary,#e2e8f0)}
.ap-approval-btn.is-allow:hover{background:rgba(74,222,128,.18);border-color:rgba(74,222,128,.5)}
 .ap-approval-btn.is-deny:hover{background:rgba(248,113,113,.16);border-color:rgba(248,113,113,.5)}
 .ap-approval-btn.is-allow-all:hover{background:rgba(251,191,36,.16);border-color:rgba(251,191,36,.5)}
/* Working indicator: in the panel header (next to the agent's name). The sidebar
   dot and the cross-panel HUD ("who is flying") are styled in GLOBAL_CSS, because
   those nodes live outside the panel (sidebar slot / document.body). */
.ap-work-spin{flex:0 0 auto;width:11px;height:11px;border-radius:50%;border:1.6px solid rgba(127,127,127,.35);border-top-color:var(--dsw-text-primary,#e2e8f0);animation:ap-spin .85s linear infinite}
.ap-tool-row{display:flex;gap:8px;font-size:11px;line-height:1.7;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;min-width:0}
/* Plan / to-do card: the agent's own checklist, in the panel's own skin. */
.ap-todo{border:1px solid var(--dsw-border,rgba(127,127,127,.22));border-radius:10px;background:rgba(127,127,127,.05);padding:8px 10px;margin:0 0 8px;display:flex;flex-direction:column;gap:3px}
.ap-todo-head{display:flex;align-items:center;justify-content:space-between;font-size:11px;letter-spacing:normal;color:var(--dsw-text-muted,#64748b);margin-bottom:2px}
.ap-todo-count{opacity:.8}
.ap-todo-item{display:flex;gap:7px;font-size:12px;line-height:1.65;color:var(--dsw-text-secondary,#94a3b8)}
.ap-todo-mark{flex:0 0 12px;display:inline-flex;align-items:center;justify-content:center;height:18px;color:var(--dsw-text-muted,#64748b)}
.ap-todo-item.is-doing{color:var(--dsw-text-primary,#e2e8f0)}
.ap-todo-item.is-doing .ap-todo-mark{color:var(--ap-warn,#fbbf24)}
.ap-todo-item.is-done{color:var(--dsw-text-muted,#64748b);text-decoration:line-through;text-decoration-color:rgba(127,127,127,.5)}
.ap-todo-item.is-done .ap-todo-mark{color:var(--ap-good,#4ade80)}
.ap-tool-glyph{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;color:var(--dsw-text-muted,#64748b)}
.ap-tool-name{flex:0 0 auto;color:var(--ap-tint)}
.ap-tool-detail{flex:1 1 auto;min-width:0;color:var(--dsw-text-muted,#64748b);white-space:pre-wrap;word-break:break-all}
.ap-act-body .ap-diffs{margin-top:0}
.ap-err{margin-top:8px;font-size:12px;color:var(--ap-err,#f87171)}
.ap-notice{margin-top:6px;font-size:11px;color:var(--dsw-text-muted,#64748b);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.ap-guard{margin:0 0 8px;padding:9px 11px;border:1px solid rgba(251,191,36,.34);border-left:3px solid var(--ap-warn,#fbbf24);border-radius:8px;background:rgba(251,191,36,.075);font-size:12px;line-height:1.65;color:var(--dsw-text-secondary,#cbd5e1)}
.ap-guard-title{font-weight:700;color:var(--ap-warn-strong,#fcd34d)}
.ap-guard-message{margin-top:2px}
.ap-guard-hint{margin-top:4px;color:var(--dsw-text-muted,#94a3b8)}
.ap-guard-meta{margin-top:4px;font-size:11px;opacity:.72}
.ap-guard-preview{margin-top:6px;font-size:11px}
.ap-guard-preview summary{cursor:pointer;color:var(--ap-tint)}
.ap-guard-preview pre{margin:5px 0 0;max-height:220px;overflow:auto;white-space:pre-wrap;word-break:break-word;font:11px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;opacity:.9}
.ap-md>:first-child{margin-top:0}
.ap-md>:last-child{margin-bottom:0}
.ap-md a{color:var(--ap-tint)}
.ap-diffs{display:flex;flex-direction:column;gap:8px;margin-top:10px}
.ap-diff{border:1px solid var(--dsw-border,rgba(127,127,127,.25));border-radius:8px;overflow:hidden;background:rgba(127,127,127,.06)}
.ap-diff-head{display:flex;align-items:center;gap:10px;padding:6px 10px;cursor:pointer;font-size:12px;border-bottom:1px solid var(--dsw-border,rgba(127,127,127,.18))}
.ap-diff-head:hover{background:rgba(127,127,127,.1)}
.ap-diff-path{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.ap-diff-stat{color:var(--dsw-text-muted,#64748b);white-space:nowrap}
.ap-diff-toggle{color:var(--ap-tint);white-space:nowrap}
.ap-diff-body{margin:0;padding:6px 0;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.6}
.ap-diff-line{padding:0 10px;white-space:pre}
.ap-diff-line.is-add{background:rgba(74,222,128,.14);color:var(--ap-diff-add,#86efac)}
.ap-diff-line.is-del{background:rgba(248,113,113,.14);color:var(--ap-diff-del,#fca5a5)}
.ap-diff-line.is-same{color:var(--dsw-text-muted,#64748b)}
.ap-compose{flex:0 0 auto;padding:10px 18px 14px;border-top:1px solid var(--dsw-border,rgba(127,127,127,.22));display:flex;flex-direction:column;gap:8px}
.ap-controls{display:flex;align-items:center;flex-wrap:wrap;gap:8px 8px;font-size:12px;color:var(--dsw-text-muted,#64748b);min-width:0}
.ap-label{white-space:nowrap;flex:0 0 auto}
.ap-model{width:220px;max-width:min(48vw,320px);min-width:0;height:26px;padding:0 8px;border-radius:8px;border:1px solid var(--dsw-border,rgba(127,127,127,.3));background:var(--dsw-specific-input-major,rgba(127,127,127,.08));color:var(--dsw-text-primary,#e2e8f0);font:inherit;font-size:12px;text-overflow:ellipsis;cursor:pointer}
.ap-model-input{cursor:text;width:200px}
.ap-note{flex:1 1 120px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right}
.ap-perm{min-width:0;max-width:170px}
.ap-perm{padding:0 8px;height:26px;border-radius:8px;border:1px solid var(--dsw-border,rgba(127,127,127,.3));background:var(--dsw-specific-input-major,rgba(127,127,127,.08));color:var(--dsw-text-primary,#e2e8f0);font:inherit;font-size:12px;cursor:pointer;max-width:210px}
.ap-model:focus{outline:none;border-color:var(--ap-tint)}

.ap-model option,.ap-perm option{background:var(--dsw-specific-input-major,#151b23);color:var(--dsw-text-primary,#e2e8f0)}
 .ap-model option:checked,.ap-perm option:checked{background:var(--dsw-alias-card-fill-hover,#3b2c20);color:var(--dsw-text-primary,#ffffff)}
 /* ★ 新建原生 select 必读：仅给容器/输入框设 color 不够。必须同时给 select 与每个 option 显式设置背景与文字色，且颜色用主题变量（--dsw-specific-input-major / --dsw-text-primary 等）随明暗切换；不要写死 color-scheme:dark（2026-12-26 深色纠正、2026-12-31 明亮主题修复）。 */
 
 .ap-approval-mode option{background-color:var(--dsw-specific-input-major,#151b23);color:var(--dsw-text-primary,#e2e8f0)}
 .ap-approval-mode option:checked{background-color:var(--dsw-alias-card-fill-hover,#1e3a5f);color:var(--dsw-text-primary,#ffffff)}
.ap-row2{display:flex;gap:8px;align-items:flex-end}
.ap-textarea{flex:1 1 auto;resize:none;padding:8px 12px;border-radius:8px;border:1px solid var(--dsw-border,rgba(127,127,127,.3));background:var(--dsw-bg-surface,rgba(127,127,127,.06));color:inherit;font:inherit;font-size:13.5px;line-height:1.6;box-sizing:border-box;transition:border-color .15s}
.ap-textarea:focus{outline:none;border-color:var(--ap-tint)}
.ap-compose .ap-textarea{border:none;background:none;padding:6px 10px 2px;min-height:46px;max-height:180px;font-size:13.5px;line-height:1.6}
.ap-compose .ap-textarea:focus{outline:none;border:none}
.ap-send{margin-left:auto;flex:0 0 auto;width:30px;height:30px;display:inline-flex;align-items:center;justify-content:center;padding:0;border-radius:var(--ap-radius,8px);border:none;font:inherit;font-size:15px;font-weight:500;cursor:pointer;background:var(--dsw-text-primary,#e2e8f0);color:var(--dsw-bg,#0b1020);transition:opacity .15s}
.ap-send-square{width:9px;height:9px;border-radius:2px;background:currentColor;display:block}
.ap-send:hover:enabled{filter:brightness(1.08)}
.ap-send:disabled{background:rgba(127,127,127,.28);color:rgba(255,255,255,.45);cursor:default}
.ap-send.is-stop{background:rgba(248,113,113,.9);color:#1a1010}
/* One visual language for all five agents: they should read exactly like the
   host's own chat. Identity comes from the header icon, not from font tricks. */
.ap-panel{--ap-radius:8px;--ap-content:var(--dsh-chat-content-width,912px)}
/* The left column owns the transcript, the composer and the status line, so all
   three are centred against the same box — the rail is a sibling, not an offset. */
.ap-left{flex:1 1 auto;min-width:0;min-height:0;display:flex;flex-direction:column}
.ap-textarea{border-radius:var(--ap-radius,8px)}
/* Structure: the assistant answers on the canvas (official-app style); only a
   user turn gets a card. The right rail is the panel's own detail column. */
.ap-bubble.is-assistant{background:transparent;border:none;border-radius:0;padding:2px 0;max-width:100%;font-size:13.5px;line-height:1.72}
/* 气泡自身不设窄的百分比上限；宽度由父列的 92% 上限约束，见上方注释。 */
.ap-bubble.is-user{max-width:100%;border-radius:12px;padding:8px 12px}
.ap-main{flex:1 1 auto;min-width:0;display:flex;min-height:0}
.ap-rail{flex:0 0 286px;min-width:0;border-left:1px solid var(--dsw-border,rgba(127,127,127,.22));padding:14px;overflow:auto;display:flex;flex-direction:column;gap:12px;background:rgba(127,127,127,.03)}
.ap-rail-title{font-size:11px;letter-spacing:normal;color:var(--dsw-text-muted,#64748b)}
.ap-threads{display:flex;flex-direction:column;gap:2px;margin:2px 0 4px}
.ap-thread{display:flex;align-items:center;gap:8px;padding:4px 8px;border:none;border-radius:6px;background:none;color:var(--dsw-text-secondary,#94a3b8);font:inherit;font-size:12px;text-align:left;cursor:pointer}
.ap-thread:hover{background:rgba(127,127,127,.12);color:var(--dsw-text-primary,#e2e8f0)}
.ap-thread.is-on{background:rgba(127,127,127,.16);color:var(--dsw-text-primary,#e2e8f0)}
.ap-thread-bar{flex:0 0 auto;width:12px;height:2px;border-radius:1px;background:currentColor;opacity:.6}
.ap-thread.is-on .ap-thread-bar{opacity:1}
.ap-thread-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* Width handles: two 10px col-resize strips just outside the content column,
   exactly like the host's transcript. They are invisible on purpose — the
   cursor is the affordance — and they sit in the wrap (not the scrollport, so
   they never extend the scroll range). */
/* ★ 拖动条：命中区收到 8px，并整体再往外挪 12px —— 否则它紧贴内容左沿，
   想从第一个字开始选词时鼠标一落就被它当成「拖宽度」。留出的 12px 空隙就是给选词用的。 */
.ap-grip{position:absolute;top:0;bottom:0;z-index:3;cursor:col-resize;width:8px}
/* 终端模式下不需要左右拉条（终端自己会跟着容器重排），藏掉免得抢鼠标 */
.ap-body-wrap.is-term > .ap-grip{display:none}
.ap-grip[data-side="left"]{right:calc(50% + min(var(--ap-content,912px) - 80px, 100% - 80px) / 2 + 12px)}
.ap-grip[data-side="right"]{left:calc(50% + min(var(--ap-content,912px) - 80px, 100% - 80px) / 2 + 12px)}
.ap-grip::after{content:'';position:absolute;top:0;bottom:0;left:50%;width:2px;margin-left:-1px;border-radius:1px;background:transparent;transition:background .12s}
.ap-grip:hover::after,.ap-grip.is-drag::after{background:var(--dsw-text-secondary,#94a3b8)}
/* 右侧「提问刻度」：一列横杠，每根代表一次提问；你正在读的那根高亮，点一根跳过去。
   ★ 右移出 24px：对话列自己有滚动条（约 12–16px），刻度压上去就抢滚动条了。 */
.ap-mmap{position:absolute;right:24px;top:50%;transform:translateY(-50%);max-height:70%;display:flex;flex-direction:column;align-items:flex-end;gap:4px;z-index:5;overflow:hidden;padding:2px 0}
.ap-mtick{flex:0 0 auto;width:9px;height:3px;border-radius:2px;border:none;padding:0;background:rgba(148,163,184,.42);cursor:pointer;transition:width .12s ease,background .12s ease}
.ap-mtick:hover{width:13px;background:var(--dsw-text-secondary,#94a3b8)}
.ap-mtick.is-on{width:13px;background:var(--ap-accent)}
.ap-rail-row{display:flex;gap:10px;justify-content:space-between;align-items:baseline;font-size:12px}
.ap-rail-key{color:var(--dsw-text-muted,#64748b);flex:0 0 auto}
.ap-rail-val{color:var(--dsw-text-secondary,#94a3b8);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right}
.ap-rail-file{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:var(--dsw-text-secondary,#94a3b8);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:2px 0}
/* Composer, matched to the host's own rules (read out of app.asar):
   centered card, max-width = the chat content width, radius-xl, a 1px border,
   the input surface colour and shadow-lv2. */
.ap-compose{width:calc(100% - 80px);max-width:calc(var(--ap-content,912px) - 80px);margin:8px auto 12px;padding:4px;border:1px solid var(--dsw-border,rgba(127,127,127,.26));border-radius:12px;background:var(--dsw-specific-input-major,rgba(127,127,127,.06));box-shadow:var(--dsw-shadow-lv2,0 2px 10px rgba(0,0,0,.16));display:flex;flex-direction:column;gap:4px;box-sizing:border-box;overflow:hidden}
.ap-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:4px;padding:4px}
.ap-tool{width:26px;height:26px;display:inline-flex;align-items:center;justify-content:center;border:none;border-radius:8px;background:none;color:var(--dsw-text-muted,#64748b);font-size:15px;line-height:1;cursor:pointer}
.ap-tool:hover:enabled,.ap-tool.is-on{background:rgba(127,127,127,.14);color:var(--dsw-text-primary,#e2e8f0)}
.ap-tool:disabled{opacity:.45;cursor:default}
.ap-row2{display:flex;gap:8px;align-items:flex-end}
.ap-queue{display:flex;flex-direction:column;gap:4px;padding:2px 4px 4px}.ap-queue-item{display:flex;align-items:center;gap:8px;padding:4px 8px;border-radius:8px;border:1px dashed var(--dsw-border,rgba(127,127,127,.3));background:rgba(127,127,127,.06);font-size:12px;color:var(--dsw-text-secondary,#94a3b8)}
/* Native terminal tab: the CLI's own TUI, our frame around it. */
.ap-term{flex:1 1 auto;min-width:0;min-height:0;height:100%;display:flex;flex-direction:column;padding:6px 10px 10px;box-sizing:border-box}
/* Terminal mode: pin the pane to the whole box instead of trusting flex sizing —
   that is what "the terminal only fills half the pane" came from. The grips are
   absolutely positioned with a higher z-index, so dragging still works. */
.ap-body-wrap.is-term > .ap-term{position:absolute;inset:0;height:auto}
.ap-term-bar{flex:0 0 auto;display:flex;align-items:center;gap:6px;padding:2px 2px 6px;font-size:11px;color:var(--dsw-text-muted,#64748b);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.ap-term-dot{width:7px;height:7px;border-radius:50%;background:var(--ap-good,#4ade80);flex:0 0 auto}
.ap-term-host{flex:1 1 auto;min-height:0;background:#0e1015;border:1px solid var(--dsw-border,rgba(127,127,127,.26));border-radius:10px;padding:4px 2px 2px 6px;overflow:hidden}
.ap-term-host .xterm{height:100%}
.ap-spacer{flex:1 1 auto}
/* 回看：同一块区域换成纯文本，可以自由滚动/复制 */
.ap-term-log{flex:1 1 auto;min-height:0;overflow:auto;white-space:pre-wrap;word-break:break-word;background:#0e1015;border:1px solid var(--dsw-border,rgba(127,127,127,.26));border-radius:10px;padding:8px 10px;color:#e2e8f0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.55}
.ap-queue-num{flex:0 0 auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:var(--dsw-text-muted,#64748b)}
.ap-queue-text{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ap-queue-btn{flex:0 0 auto;width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;border:none;border-radius:6px;background:none;color:var(--dsw-text-muted,#64748b);font-size:13.5px;line-height:1;cursor:pointer}
.ap-queue-btn:hover{background:rgba(127,127,127,.16);color:var(--dsw-text-primary,#e2e8f0)}
.ap-attachments{display:flex;flex-wrap:wrap;gap:6px}
.ap-att{position:relative;width:58px;height:58px;border-radius:8px;overflow:hidden;border:1px solid var(--dsw-border,rgba(127,127,127,.28))}
.ap-att img{width:100%;height:100%;object-fit:cover;display:block}
.ap-att-x{position:absolute;top:2px;right:2px;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;border:none;background:rgba(0,0,0,.62);color:#fff;font:inherit;font-size:11px;line-height:1;cursor:pointer;padding:0}
.ap-att-img{max-width:180px;max-height:140px;border-radius:8px;display:block}
.ap-attach{align-self:flex-end}
.ap-status{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;padding:5px 16px 8px;font-family:var(--ap-font);font-size:11px;font-variant-numeric:tabular-nums;color:var(--dsw-text-muted,#64748b)}
.ap-status-bit{white-space:nowrap}
.ap-status-bit + .ap-status-bit::before{content:''}
.ap-turn-actions{display:flex;gap:2px;padding:2px 0 0;opacity:.55;transition:opacity .15s}
.ap-turn:hover .ap-turn-actions,.ap-turn-actions:hover,.ap-turn-actions:focus-within{opacity:1}
.ap-link{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:none;border-radius:4px;background:none;color:var(--dsw-text-muted, #64748b);cursor:pointer;transition:color .12s,background .12s}
.ap-link:hover{background:rgba(127,127,127,.14);color:var(--dsw-text-primary,#e2e8f0)}
.ap-link:focus-visible{outline:1px solid var(--dsw-text-muted, #64748b);outline-offset:1px}
`;

    const timeAgo = (ms) => {
      const diff = Math.max(0, Date.now() - Number(ms || 0));
      if (diff < 60_000) return '刚刚';
      if (diff < 3_600_000) return `${Math.round(diff / 60_000)} 分钟前`;
      if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)} 小时前`;
      return `${Math.round(diff / 86_400_000)} 天前`;
    };

    const threadTitle = (thread) => thread.title
      || (thread.messages.find((message) => message.role === 'user') || {}).text?.slice(0, 60)
      || '未命名';

    /* ── 交付产物：agent 交回来的文件直接在面板里看 ────────────────────────────
       图片点一下放大、视频直接播、网页 / PDF 内嵌、文本内联，其它给下载。
       只读：文件由宿主的 /dsh-ai-panel/file 提供（限定工作目录 + 白名单类型），
       面板自己一个字节都不写。类型表与抽路径规则和 artifacts.js 保持一致
       （浏览器端不能 import 它，所以这里有一份同样的规则）。 */

    const ARTIFACT_KINDS = (() => {
      const groups = {
        image: 'png jpg jpeg gif webp bmp avif svg ico',
        video: 'mp4 webm mov m4v mkv',
        audio: 'mp3 wav m4a ogg flac',
        pdf: 'pdf',
        html: 'html htm',
        text: 'txt md markdown csv log json jsonc yaml yml xml toml ini',
        code: 'js ts tsx jsx py go rs java c cpp h hpp cs rb php sh ps1 bat sql',
        office: 'docx xlsx pptx doc xls ppt odt ods odp',
        archive: 'zip 7z rar tar gz tgz bz2',
      };
      const table = Object.create(null);
      for (const [kind, list] of Object.entries(groups)) {
        for (const ext of list.split(' ')) table[ext] = kind;
      }
      return table;
    })();

    const artifactKind = (filePath) => {
      const name = String(filePath || '').split(/[\\/]/).pop() || '';
      const dot = name.lastIndexOf('.');
      return dot > 0 ? ARTIFACT_KINDS[name.slice(dot + 1).toLowerCase()] || null : null;
    };
    const artifactName = (filePath) => String(filePath || '').split(/[\\/]/).pop() || String(filePath || '');
    const artifactUrl = (filePath, download) => `/dsh-ai-panel/file?path=${encodeURIComponent(filePath)}${download ? '&dl=1' : ''}`;
    const artifactSize = (bytes) => {
      const count = Number(bytes) || 0;
      if (count < 1024) return `${count} B`;
      if (count < 1024 * 1024) return `${(count / 1024).toFixed(1)} KB`;
      if (count < 1024 * 1024 * 1024) return `${(count / 1024 / 1024).toFixed(1)} MB`;
      return `${(count / 1024 / 1024 / 1024).toFixed(2)} GB`;
    };

    /* ── 产物卡片的「长相」（2026-12-17 晚）──────────────────────────────────────────
       用户：「你可以看到你自己的 ui 输出和产物交付的样式吗？他们的怎么看着就那么的别扭呢？」
       派塔台早先的卡片是一条 mono 文件名 + 一排三个描边小按钮（查看/下载/打开），像工具栏，不像交付物。
       现在照宿主的交付物卡片（dsh-client-ui-deliverables 的 PresentedFileCard / Deliverables.module.css）做：
       60px 高、左 40px 文件类型图标块、右两行字（13px/500 文件名 + 10px 类型·大小），
       操作收成右侧的幽灵图标按钮；悬停时副标题换成「点击查看」、卡片底色换成 card-fill-hover。
       颜色/圆角/字体全部走宿主的 --dsw-alias-* / --dsw-radius-* token（深色浅色主题自动跟随），
       并借了 cc-switch 卡片「品牌色图标块 + 粗标题 + 轻副标题」的层次。 */
    const ARTIFACT_TYPE_LABELS = {
      md: 'Markdown', markdown: 'Markdown', txt: '纯文本', csv: 'CSV 表格', log: '日志',
      json: 'JSON', jsonc: 'JSON', yaml: 'YAML', yml: 'YAML', xml: 'XML', toml: 'TOML', ini: '配置',
      js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', jsx: 'JavaScript',
      py: 'Python', go: 'Go', rs: 'Rust', java: 'Java', c: 'C', cpp: 'C++', h: 'C 头文件', hpp: 'C++ 头文件',
      cs: 'C#', rb: 'Ruby', php: 'PHP', sh: 'Shell', ps1: 'PowerShell', bat: '批处理', sql: 'SQL',
      html: '网页', htm: '网页', pdf: 'PDF 文档',
      png: 'PNG 图片', jpg: 'JPEG 图片', jpeg: 'JPEG 图片', gif: 'GIF 图片', webp: 'WebP 图片', bmp: 'BMP 图片', avif: 'AVIF 图片', svg: 'SVG 矢量图', ico: '图标',
      mp4: 'MP4 视频', webm: 'WebM 视频', mov: 'MOV 视频', m4v: 'M4V 视频', mkv: 'MKV 视频',
      mp3: 'MP3 音频', wav: 'WAV 音频', m4a: 'M4A 音频', ogg: 'OGG 音频', flac: 'FLAC 音频',
      docx: 'Word 文档', doc: 'Word 文档', odt: 'Word 文档', xlsx: 'Excel 表格', xls: 'Excel 表格', ods: 'Excel 表格',
      pptx: 'PowerPoint 演示', ppt: 'PowerPoint 演示', odp: 'PowerPoint 演示',
      zip: 'ZIP 压缩包', '7z': '7Z 压缩包', rar: 'RAR 压缩包', tar: 'TAR 归档', gz: 'GZIP 压缩包', tgz: 'GZIP 压缩包', bz2: 'BZIP2 压缩包',
    };
    const artifactExt = (filePath) => {
      const name = artifactName(filePath);
      const dot = name.lastIndexOf('.');
      return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
    };
    const artifactTypeLabel = (filePath, kind) => {
      const ext = artifactExt(filePath);
      return ARTIFACT_TYPE_LABELS[ext]
        || ({ text: '文本', code: '代码', pdf: 'PDF 文档', html: '网页', image: '图片', video: '视频', audio: '音频', office: '办公文档', archive: '压缩包' }[kind] || '文件');
    };
    const artifactVariant = (kind, filePath) => {
      const ext = artifactExt(filePath);
      if (kind === 'text') return ext === 'csv' ? 'sheet' : 'doc';
      if (kind === 'office') {
        if (/^(xls|xlsx|ods)$/.test(ext)) return 'sheet';
        if (/^(ppt|pptx|odp)$/.test(ext)) return 'slides';
        return 'doc';
      }
      return kind || 'doc';
    };
    /** 文件类型图标块（40×40，颜色随类型；几何图形全内联，不依赖宿主内部组件）。 */
    const artifactGlyph = (kind, filePath) => {
      const variant = artifactVariant(kind, filePath);
      const P = (d, extra) => h('path', Object.assign({ d }, extra || {}));
      const page = () => [
        P('M7 3.2h6.3l4.3 4.3v11.3a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5.2a2 2 0 0 1 2-2Z'),
        P('M13.2 3.3v4.3h4.3'),
      ];
      let shapes;
      if (variant === 'code') {
        shapes = [P('M8.6 7.2 4.7 12l3.9 4.8'), P('M15.4 7.2l3.9 4.8-3.9 4.8'), P('M13.4 5.4l-2.8 13.2')];
      } else if (variant === 'sheet') {
        shapes = [...page(), P('M8.6 12h6.8a.6.6 0 0 1 .6.6v5a.6.6 0 0 1-.6.6H8.6a.6.6 0 0 1-.6-.6v-5a.6.6 0 0 1 .6-.6Z'), P('M8 14.6h8'), P('M12 12v6')];
      } else if (variant === 'slides') {
        shapes = [P('M4.2 5h15.6a.8.8 0 0 1 .8.8v9.4a.8.8 0 0 1-.8.8H4.2a.8.8 0 0 1-.8-.8V5.8a.8.8 0 0 1 .8-.8Z'), P('M12 16v4'), P('M8.4 20h7.2'), P('M9.6 11.8l1.8-1.8 1.6 1.6 2.8-2.8')];
      } else if (variant === 'pdf') {
        shapes = [...page(), P('M8.3 12.4h7.1'), P('M8.3 15.1h7.1'), P('M8.3 17.8h4.2')];
      } else if (variant === 'html') {
        shapes = [h('circle', { cx: 12, cy: 12, r: 8.3 }), P('M3.8 12h16.4'), h('ellipse', { cx: 12, cy: 12, rx: 3.8, ry: 8.3 })];
      } else if (variant === 'image') {
        shapes = [h('rect', { x: 3.4, y: 4.8, width: 17.2, height: 14.4, rx: 2.4 }), h('circle', { cx: 8.4, cy: 9.4, r: 1.5 }), P('M4.6 17.6l4.6-4.6 3.1 3.1 2.4-2.4 4.8 4.8')];
      } else if (variant === 'video') {
        shapes = [h('rect', { x: 3.4, y: 5.8, width: 17.2, height: 12.4, rx: 2.6 }), P('M10.2 9.2v5.6l4.9-2.8z', { fill: 'currentColor', stroke: 'none' })];
      } else if (variant === 'audio') {
        shapes = [P('M9 17.6V6.4l9-1.8v10.9'), h('circle', { cx: 6.8, cy: 17.6, r: 2.2, fill: 'currentColor', stroke: 'none' }), h('circle', { cx: 15.8, cy: 16.1, r: 2.2, fill: 'currentColor', stroke: 'none' })];
      } else if (variant === 'archive') {
        shapes = [P('M4.4 8V6.4a1.6 1.6 0 0 1 1.6-1.6h12a1.6 1.6 0 0 1 1.6 1.6V8'), h('rect', { x: 3.6, y: 8, width: 16.8, height: 3, rx: 0.8 }), P('M5.4 11v7.4a1.6 1.6 0 0 0 1.6 1.6h10a1.6 1.6 0 0 0 1.6-1.6V11'), P('M10 14h4')];
      } else {
        shapes = [...page(), P('M8.3 12.2h6.6'), P('M8.3 15h6.6'), P('M8.3 17.8h3.8')];
      }
      return h('span', { className: `ap-art-tile is-${variant}`, 'aria-hidden': 'true' },
        h('svg', { viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }, ...shapes));
    };
    const ARTIFACT_ICON_DOWNLOAD = h('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
      h('path', { d: 'M12 4v11' }), h('path', { d: 'm7.5 10.8 4.5 4.5 4.5-4.5' }), h('path', { d: 'M5 19.5h14' }));
    const ARTIFACT_ICON_OPEN = h('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
      h('path', { d: 'M14 5h5v5' }), h('path', { d: 'M19 5l-8 8' }), h('path', { d: 'M11 6.5H7.5A2.5 2.5 0 0 0 5 9v7.5A2.5 2.5 0 0 0 7.5 19H15a2.5 2.5 0 0 0 2.5-2.5V13' }));

    /** 抽路径时遇到就截断的字符（引号、尖括号、竖线、通配符、括号尾巴、中文标点…）。 */
    const ARTIFACT_STOP = new Set([
      '\n', '\r', '\t', '\0',
      '"', "'", '`',
      '<', '>', '|', '*', '?',
      ')', ',', ';', ']', '}',
      '。', '，', '、', '；', '：', '！', '？',
      '（', '）', '【', '】', '《', '》', '「', '」', '『', '』',
      '“', '”', '‘', '’', '…', '·', '—', '～', '\u3000',
    ]);
    /** 先把 URL 整段涂掉：https://… / file://… 里的斜杠不是路径。 */
    const ARTIFACT_URL_RE = /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s"'<>`|)\]}\\,;*?。，、；：！？（）【】《》「」『』“”‘’…·—～]+/g;
    /** 锚点前面若是这些字符，它就不是一条独立的绝对路径（URL / 已有路径内部 / 相对写法）。 */
    const ARTIFACT_PREV_BLOCKS = /[A-Za-z0-9:/\\.~%]/;

    const artifactIsAnchor = (text, index) => {
      const head = text[index];
      const prev = index > 0 ? text[index - 1] : '';
      const blocked = ARTIFACT_PREV_BLOCKS.test(prev);
      if ((head >= 'A' && head <= 'Z') || (head >= 'a' && head <= 'z')) {
        const next = text[index + 2];
        return text[index + 1] === ':' && (next === '/' || next === '\\') && !blocked;
      }
      if (head === '\\') {
        return text[index + 1] === '\\' && !blocked && /^[^\\/\s]+\\[^\\/\s]+/.test(text.slice(index + 2));
      }
      return head === '/' && !blocked;
    };

    /** 把「从锚点扫到停止符」的粗候选收成一条像样的路径（路径里允许空格，后面常跟着人话）。 */
    const artifactCandidate = (raw) => {
      let out = String(raw).replace(/^[\s"'`(<[{]+/, '').replace(/[\s"'`)>\]}.,;:!?]+$/, '');
      out = out.replace(/[\\/]+$/, '');
      if (!out) return '';
      if (artifactKind(out)) return out;
      const tokens = out.split(' ');
      for (let count = tokens.length - 1; count >= 1; count -= 1) {
        const prefix = tokens.slice(0, count).join(' ').replace(/[\s"'`)>\]}.,;:!?]+$/, '');
        if (prefix && artifactKind(prefix)) return prefix;
      }
      return '';
    };

    /** 纯函数：从一段文字里抽出「绝对路径 + 白名单扩展名」的产物路径，去重、保序。 */
    const collectArtifactPaths = (text) => {
      if (typeof text !== 'string' || !text) return [];
      try {
        const masked = text.replace(ARTIFACT_URL_RE, (match) => ' '.repeat(match.length));
        const out = [];
        const seen = new Set();
        let index = 0;
        while (index < masked.length) {
          if (!artifactIsAnchor(masked, index)) { index += 1; continue; }
          let end = index + 1;
          while (end < masked.length && !ARTIFACT_STOP.has(masked[end]) && !artifactIsAnchor(masked, end)) end += 1;
          const candidate = artifactCandidate(masked.slice(index, end));
          if (candidate && !seen.has(candidate)) { seen.add(candidate); out.push(candidate); }
          index = end > index ? end : index + 1;
        }
        return out;
      } catch { return []; }
    };

    /** 灯箱挂在 document.body 上（面板之外），宿主没给 react-dom 时退回面板内渲染。 */
    let ReactDOM = null;
    try { ReactDOM = require('react-dom') } catch { ReactDOM = null }
    const toBody = (node) => {
      try {
        if (ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined') {
          return ReactDOM.createPortal(node, document.body);
        }
      } catch { /* 退回面板内渲染 */ }
      return node;
    };

    /**
     * 「＋」菜单（用户 15:04 反馈）：点开不再直接弹系统的选文件框，而是像宿主那样
     * 先给两节可选的条目——「添加」与「常用指令」。键盘 ↑/↓ 选、Enter 执行、Esc 关；
     * 点菜单外面也关。挂在 document.body 上，样式在 GLOBAL_CSS。
     */
    function PlusMenu({ items, anchor, anchorEl, onClose }) {
      const [active, setActive] = React.useState(-1);
      const order = items.map((item, index) => (item.disabled ? -1 : index)).filter((index) => index >= 0);
      const step = (delta) => {
        if (!order.length) return;
        setActive((current) => {
          const at = order.indexOf(current);
          if (at < 0) return order[delta > 0 ? 0 : order.length - 1];
          return order[(at + delta + order.length) % order.length];
        });
      };
      React.useEffect(() => {
        const onKey = (event) => {
          if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
          if (event.key === 'ArrowDown') { event.preventDefault(); step(1); return; }
          if (event.key === 'ArrowUp') { event.preventDefault(); step(-1); return; }
          if (event.key !== 'Enter') return;
          const item = items[active];
          // Nothing highlighted yet: leave Enter alone so a half-typed message is not lost.
          if (!item || item.disabled) return;
          event.preventDefault();
          onClose();
          item.run();
        };
        const onPointer = (event) => {
          const target = event.target;
          // The button toggles the menu itself, so its own click must not be treated as "outside".
          if (target?.closest?.('.ap-plus')) return;
          if (anchorEl && anchorEl.contains?.(target)) return;
          onClose();
        };
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('mousedown', onPointer, true);
        return () => {
          window.removeEventListener('keydown', onKey, true);
          window.removeEventListener('mousedown', onPointer, true);
        };
      });
      const sections = [];
      items.forEach((item) => {
        const last = sections[sections.length - 1];
        if (last && last.title === item.section) last.items.push(item);
        else sections.push({ title: item.section, items: [item] });
      });
      let index = -1;
      return toBody(h('div', {
        className: 'ap-plus',
        role: 'menu',
        'aria-label': '添加与常用指令',
        style: anchor.above
          ? { left: anchor.left, bottom: anchor.bottom }
          : { left: anchor.left, top: anchor.top },
      }, sections.map((section) => h(React.Fragment, { key: section.title },
        h('div', { className: 'ap-plus-sec' }, section.title),
        section.items.map((item) => {
          index += 1;
          const at = index;
          return h('button', {
            key: item.id,
            type: 'button',
            role: 'menuitem',
            className: `ap-plus-row${at === active ? ' is-on' : ''}`,
            disabled: Boolean(item.disabled),
            onMouseEnter: () => setActive(at),
            onClick: () => { onClose(); item.run(); },
          },
          h('span', { className: 'ap-plus-ico' }, menuIcon(item.icon)),
          h('span', { className: 'ap-plus-text' },
            h('span', { className: 'ap-plus-name' }, item.label),
            item.hint ? h('span', { className: 'ap-plus-hint' }, item.hint) : null));
        })))));
    }

    /** HEAD 探一下：面板读得到的才出卡片（不在工作目录 / 不是白名单类型 ⇒ 静默不显示）。 */
    function useArtifactProbe(filePath) {
      const [probe, setProbe] = React.useState({ ok: null, size: 0 });
      React.useEffect(() => {
        let alive = true;
        setProbe({ ok: null, size: 0 });
        fetch(artifactUrl(filePath), { method: 'HEAD' })
          .then((response) => {
            if (!alive) return;
            setProbe(response.ok
              ? { ok: true, size: Number(response.headers.get('content-length') || 0) }
              : { ok: false, size: 0 });
          })
          .catch(() => { if (alive) setProbe({ ok: false, size: 0 }); });
        return () => { alive = false; };
      }, [filePath]);
      return probe;
    }

    function ArtifactCard({ path: filePath, onZoom, textPreview, showMissing, size }) {
      const probe = useArtifactProbe(filePath);
      const kind = artifactKind(filePath);
      const name = artifactName(filePath);
      // HEAD 没带回 content-length 时，用服务端随 artifacts 事件给的字节数（否则紧凑卡片上显示「0 B」）。
      const shownBytes = probe.size || Number(size) || 0;
      const [text, setText] = React.useState(null);
      const [expanded, setExpanded] = React.useState(false);
      const [error, setError] = React.useState('');
      const [viewing, setViewing] = React.useState(false);
      const wantsText = (kind === 'text' || kind === 'code') && Boolean(textPreview);
      React.useEffect(() => {
        if (probe.ok !== true || !wantsText) return undefined;
        let alive = true;
        setText(null);
        fetch(artifactUrl(filePath))
          .then((response) => (response.ok ? response.text() : Promise.reject(new Error(`HTTP ${response.status}`))))
          .then((body) => { if (alive) setText(String(body).slice(0, 200000)); })
          .catch(() => { if (alive) setText(''); });
        return () => { alive = false; };
      }, [filePath, probe.ok, wantsText]);
      if (probe.ok === null || !kind) return null;
      if (probe.ok === false) {
        // 2026-12-17：本轮产物的文件被移走/删掉时，卡片不再无声消失（用户会以为「没持久保存」）——
        // 留一张灰卡说明；其它地方（正文里顺带提到的路径）照旧静默隐藏，免得多出噪音。
        if (!showMissing) return null;
        return h('div', { className: 'ap-art ap-art-missing' },
          h('div', { className: 'ap-art-head' },
            artifactGlyph(kind, filePath),
            h('span', { className: 'ap-art-info' },
              h('span', { className: 'ap-art-name', title: filePath }, name),
              h('span', { className: 'ap-art-desc ap-art-desc-missing' }, '文件已不在了（被移走或删除）'))));
      }
      const openWithSystem = () => {
        setError('');
        fetch('/dsh-ai-panel/open', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: filePath }),
        })
          .then((response) => response.json().catch(() => ({}))
            .then((data) => (response.ok ? data : Promise.reject(new Error(data.error || `HTTP ${response.status}`)))))
          .then(() => setError(''))
          .catch((reason) => setError(String(reason.message || reason)));
      };
      // 2026-12-17 用户「本轮产物我点不了啊」：整张卡片可点 —— 文本/代码/网页/PDF 点开是面板内预览浮层
      // （图片仍走缩放灯箱），Office/压缩包等没有内嵌预览的交给系统默认程序。
      const inPanel = kind === 'text' || kind === 'code' || kind === 'pdf' || kind === 'html';
      const clickable = inPanel || kind === 'image' || kind === 'office' || kind === 'archive';
      const openCard = (event) => {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
        if (kind === 'image') { if (onZoom) onZoom(filePath); return; }
        if (inPanel) { setViewing(true); return; }
        openWithSystem();
      };
      let body = null;
      if (kind === 'image') {
        body = h('img', {
          className: 'ap-art-img', src: artifactUrl(filePath), alt: name, loading: 'lazy',
          title: '点击放大', onClick: () => onZoom && onZoom(filePath),
        });
      } else if (kind === 'video') {
        body = h('video', { className: 'ap-art-video', src: artifactUrl(filePath), controls: true, preload: 'metadata' });
      } else if (kind === 'audio') {
        body = h('audio', { className: 'ap-art-audio', src: artifactUrl(filePath), controls: true, preload: 'metadata' });
      } else if (kind === 'pdf') {
        body = h('iframe', { className: 'ap-art-frame', src: artifactUrl(filePath), title: name });
      } else if (kind === 'html') {
        // sandbox=""：页面落在不透明源里，读不到面板的存储，也调不动面板接口。
        body = h('iframe', { className: 'ap-art-frame', src: artifactUrl(filePath), title: name, sandbox: '' });
      } else if (wantsText) {
        body = h(React.Fragment, null,
          h('pre', { className: 'ap-art-pre' }, text === null ? '读取中…' : (expanded ? text : text.slice(0, 4000))),
          text && text.length > 4000
            ? h('button', { className: 'ap-art-more', onClick: (event) => { event.stopPropagation(); setExpanded((value) => !value); } },
              expanded ? '收起' : `展开全部（${artifactSize(text.length)} 文本）`)
            : null);
      }
      // 卡片副标题：类型 · 大小（例：Markdown · 9.2 KB）；悬停时换成动作提示（照宿主「预览提示」的做法）。
      const typeLabel = artifactTypeLabel(filePath, kind);
      const metaText = shownBytes > 0 ? `${typeLabel} · ${artifactSize(shownBytes)}` : typeLabel;
      const hoverHint = kind === 'image' ? '点击放大查看'
        : inPanel ? '点击查看'
          : (kind === 'office' || kind === 'archive') ? '点击用系统程序打开' : '';
      // 内嵌画框 / 播放器的卡片占满整行（半栏放不下 420px 高的 PDF 画框与控制条）；图片仍可两栏并排。
      const wide = kind === 'pdf' || kind === 'html' || kind === 'video' || kind === 'audio';
      return h(React.Fragment, null,
        h('div', {
          className: `ap-art ap-art-${kind}${clickable ? ' is-click' : ''}${wide ? ' is-wide' : ''}`,
          onClick: clickable ? openCard : undefined,
          title: clickable ? filePath : undefined,
        },
        // 2026-12-17 晚重排：整张卡仍是「点哪都能打开」（头部、留白都冒泡到根 onClick）；
        // 只有右侧两个幽灵图标按钮各自 stopPropagation，不会误触预览。
        h('div', { className: 'ap-art-head' },
          artifactGlyph(kind, filePath),
          h('span', { className: 'ap-art-info' },
            h('span', { className: 'ap-art-name', title: filePath }, name),
            h('span', { className: 'ap-art-desc' },
              h('span', { className: 'ap-art-desc-a' }, metaText),
              hoverHint ? h('span', { className: 'ap-art-desc-b' }, hoverHint) : null)),
          h('span', { className: 'ap-art-actions' },
            h('a', {
              className: 'ap-art-ico', href: artifactUrl(filePath, true), download: name,
              title: '下载到本机', 'aria-label': `下载 ${name}`,
              onClick: (event) => event.stopPropagation(),
            }, ARTIFACT_ICON_DOWNLOAD),
            h('button', {
              type: 'button', className: 'ap-art-ico',
              onClick: (event) => { event.stopPropagation(); openWithSystem(); },
              title: '用系统默认程序打开（代码文件只打开它所在的文件夹，不会执行）',
              'aria-label': `用系统程序打开 ${name}`,
            }, ARTIFACT_ICON_OPEN),
            error ? h('span', { className: 'ap-art-err', title: error }, '打不开') : null)),
        body ? h('div', { className: 'ap-art-body' }, body) : null),
        viewing ? h(ArtifactViewer, { path: filePath, onClose: () => setViewing(false) }) : null);
    }

    /** 全屏看图：缩放、下载、新窗口；点背景或按 Esc 关闭。 */
    function ArtifactLightbox({ path: filePath, onClose }) {
      const [zoom, setZoom] = React.useState(1);
      React.useEffect(() => {
        const onKey = (event) => { if (event.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [onClose]);
      const name = artifactName(filePath);
      return toBody(h('div', {
        className: 'ap-art-lb', role: 'dialog', 'aria-modal': 'true', onClick: onClose,
      },
      h('div', { className: 'ap-art-lb-bar', onClick: (event) => event.stopPropagation() },
        h('span', { className: 'ap-art-lb-name', title: filePath }, name),
        h('button', { className: 'ap-art-lb-btn', onClick: () => setZoom((value) => Math.max(0.25, value / 1.5)) }, '缩小'),
        h('span', { className: 'ap-art-lb-zoom' }, `${Math.round(zoom * 100)}%`),
        h('button', { className: 'ap-art-lb-btn', onClick: () => setZoom((value) => Math.min(8, value * 1.5)) }, '放大'),
        h('button', { className: 'ap-art-lb-btn', onClick: () => setZoom(1) }, '原始'),
        h('a', { className: 'ap-art-lb-btn', href: artifactUrl(filePath, true), download: name }, '下载'),
        h('a', {
          className: 'ap-art-lb-btn', href: artifactUrl(filePath), target: '_blank', rel: 'noopener noreferrer',
        }, '新窗口'),
        h('button', {
          type: 'button', className: 'ap-art-lb-btn is-close', title: '只关闭这个产物预览（Esc），不会关闭 DSH', 'aria-label': '关闭产物预览', onClick: onClose,
        }, '关闭预览（Esc）')),
      h('div', { className: 'ap-art-lb-scroll', onClick: (event) => event.stopPropagation() },
        h('img', {
          className: 'ap-art-lb-img', src: artifactUrl(filePath), alt: name,
          style: zoom > 1 ? { width: `${zoom * 100}%`, maxWidth: 'none' } : { width: 'auto', maxWidth: '100%' },
          onClick: () => setZoom((value) => (value > 1 ? 1 : 2)),
        }))));
    }

    /**
     * 产物预览浮层（2026-12-17 用户「本轮产物 我点不了啊」）：点卡片就把文件打开看 ——
     * 文本/代码看全文（可滚动复制），网页/PDF 大画框，音视频带控制条，图片可缩放；
     * Office/压缩包等面板里看不了内容的，卡片直接交给系统默认程序。Esc 或点背景关闭。
     */
    function ArtifactViewer({ path: filePath, onClose }) {
      const kind = artifactKind(filePath);
      const name = artifactName(filePath);
      const [text, setText] = React.useState(null);
      const [error, setError] = React.useState('');
      React.useEffect(() => {
        const onKey = (event) => { if (event.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [onClose]);
      const wantsText = kind === 'text' || kind === 'code';
      React.useEffect(() => {
        if (!wantsText) return undefined;
        let alive = true;
        setText(null);
        fetch(artifactUrl(filePath))
          .then((response) => (response.ok ? response.text() : Promise.reject(new Error(`HTTP ${response.status}`))))
          .then((body) => { if (alive) setText(String(body).slice(0, 400000)); })
          .catch((reason) => { if (alive) { setText(''); setError(String(reason.message || reason)); } });
        return () => { alive = false; };
      }, [filePath, wantsText]);
      const openWithSystem = () => {
        setError('');
        fetch('/dsh-ai-panel/open', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: filePath }),
        })
          .then((response) => response.json().catch(() => ({}))
            .then((data) => (response.ok ? data : Promise.reject(new Error(data.error || `HTTP ${response.status}`)))))
          .catch((reason) => setError(String(reason.message || reason)));
      };
      let content = null;
      if (kind === 'text' || kind === 'code') {
        content = h('pre', { className: 'ap-art-view-pre' }, text === null ? '读取中…' : text);
      } else if (kind === 'html') {
        // sandbox=""：不透明源，脚本不跑、读不到面板存储 —— 和卡片里的小画框同一条安全口径。
        content = h('iframe', { className: 'ap-art-view-frame', src: artifactUrl(filePath), title: name, sandbox: '' });
      } else if (kind === 'pdf') {
        content = h('iframe', { className: 'ap-art-view-frame', src: artifactUrl(filePath), title: name });
      } else if (kind === 'video') {
        content = h('video', { className: 'ap-art-view-video', src: artifactUrl(filePath), controls: true });
      } else if (kind === 'audio') {
        content = h('audio', { className: 'ap-art-view-audio', src: artifactUrl(filePath), controls: true });
      } else if (kind === 'image') {
        content = h('img', { className: 'ap-art-view-img', src: artifactUrl(filePath), alt: name });
      } else {
        content = h('div', { className: 'ap-art-view-note' }, '这种文件面板里看不了内容 —— 点右上「用系统程序打开」。');
      }
      return toBody(h('div', {
        className: 'ap-art-lb', role: 'dialog', 'aria-modal': 'true', onClick: onClose,
      },
      h('div', { className: 'ap-art-lb-bar', onClick: (event) => event.stopPropagation() },
        h('span', { className: 'ap-art-lb-name', title: filePath }, name),
        h('a', { className: 'ap-art-lb-btn', href: artifactUrl(filePath, true), download: name }, '下载'),
        h('button', { className: 'ap-art-lb-btn', onClick: openWithSystem }, '用系统程序打开'),
        h('button', {
          type: 'button', className: 'ap-art-lb-btn is-close', title: '只关闭这个产物预览（Esc），不会关闭 DSH', 'aria-label': '关闭产物预览', onClick: onClose,
        }, '关闭预览（Esc）')),
      h('div', { className: 'ap-art-view-body', onClick: (event) => event.stopPropagation() }, content),
      error ? h('div', { className: 'ap-art-view-err' }, error) : null));
    }

    /** 一条回答里提到的产物：媒体直接内嵌，文本/代码内联预览，其它给下载 / 打开。 */
    function ArtifactList({ text }) {
      const paths = React.useMemo(() => collectArtifactPaths(text).slice(0, 12), [text]);
      const [zoom, setZoom] = React.useState('');
      if (!paths.length) return null;
      return h(React.Fragment, null,
        h('div', { className: 'ap-art-list' },
          // 2026-12-17：对话里的交付物卡片恢复紧凑的一行条（点卡片 / 「查看」再见全文）。
          // 之前把正文预览直接内联在对话流里，一张卡片就吃掉半屏，codex 的长回答整屏都是文件内容。
          paths.map((filePath) => h(ArtifactCard, { key: filePath, path: filePath, onZoom: setZoom }))),
        zoom ? h(ArtifactLightbox, { path: zoom, onClose: () => setZoom('') }) : null);
    }

    /**
     * 本轮产物（2026-12-16）：agent 这一轮在工作目录里新写/改过的文件，服务端按 mtime 挑好后随
     * `artifacts` 事件发来，这里渲染成和「提到的产物」同款的一行条 —— 点卡片弹出预览浮层看全文
     * （图片放大、网页 / PDF 大画框、音视频带控制条），其它可下载或交给系统默认程序打开。
     * 这样 agent 不必在回答里写出绝对路径，用户也能点开就看到它交付的东西。
     * 2026-12-17：不再内联正文预览（太占屏）；服务端已滤掉追踪底账/提示词等内部文件，这里对
     * 旧消息里已存下的 artifacts 再做一次同样的过滤，让被淹过的会话也恢复可读。
     */
    const TURN_ART_NOISE_DIR = /^(?:node_modules|\.git|\.hg|\.svn|\.venv|venv|__pycache__|\.next|\.nuxt|\.cache|\.pnpm-store|\.npm|\.yarn|dist|build|coverage|\.idea|\.vscode|tmp|logs?|cache|state|states|sessions?|history|backups?|tracking|\.story|追踪|追蹤)$/i;
    const TURN_ART_NOISE_NAME = /^(?:tracking\b|_?tracking[-_]|writer_prompt\b|prompt[-_]|\.)/i;
    const TURN_ART_NOISE_EXT = /\.(?:bak|tmp|temp|log|lock|swp|swo|orig|rej)$/i;
    function isNoiseTurnArtifact(filePath) {
      const parts = String(filePath || '').split(/[\\/]+/).filter(Boolean);
      if (!parts.length) return true;
      const name = parts[parts.length - 1];
      if (TURN_ART_NOISE_NAME.test(name) || TURN_ART_NOISE_EXT.test(name) || /\.bak[-.]/i.test(name)) return true;
      return parts.slice(0, -1).some((segment) => segment.startsWith('.') || TURN_ART_NOISE_DIR.test(segment));
    }
    function TurnArtifacts({ items }) {
      const [zoom, setZoom] = React.useState('');
      if (!items || !items.length) return null;
      return h(React.Fragment, null,
        h('div', { className: 'ap-turn-arts' },
          h('div', { className: 'ap-turn-arts-head' },
            h('span', { className: 'ap-turn-arts-title' }, '本轮产物'),
            h('span', { className: 'ap-turn-arts-count', title: `${items.length} 个文件` }, String(items.length)),
            h('span', { className: 'ap-turn-arts-tip' }, '点卡片即可查看')),
          h('div', { className: 'ap-art-list' },
            items.map((item) => h(ArtifactCard, { key: item.path, path: item.path, onZoom: setZoom, showMissing: true, size: item.size })))),
        zoom ? h(ArtifactLightbox, { path: zoom, onClose: () => setZoom('') }) : null);
    }

    /* ── OpenUI 卡片（2026-12-16 试点）：回答里如果带 OpenUI Lang，就交给官方渲染器画成卡片 ──
       渲染发生在 /dsh-ai-panel/static?file=openui-frame.html 这个同源 iframe 里（sandbox 只给
       allow-scripts：不透明源，读不到面板存储也调不动面板接口）。面板 → 画框发 Lang（postMessage），
       画框 → 面板回 ready / height / action / state。点卡片上 @ToAssistant 的按钮时，画框把
       humanFriendlyMessage（+ formState）抛回来，这里把它填进输入框 —— 要不要发由人按 Enter 决定。 */
    const looksLikeOpenUILang = (value) => {
      const text = String(value ?? '').trim()
      if (text.length < 8) return false
      if (/^#{1,6}\s/.test(text) || /```/.test(text)) return false
      return /\broot\s*=/.test(text) && /^\s*[A-Za-z_]\w*\s*=/m.test(text) && /\w+\(/.test(text)
    };

    /** 从回答里取 OpenUI Lang：认 ```openui / ```openui-lang 围栏，也认整条回答就是 Lang（官方提示要求的形态）。 */
    const collectOpenUILang = (text) => {
      const raw = String(text ?? '')
      if (!raw.trim()) return [];
      const out = [];
      const fence = /```[ \t]*([A-Za-z][\w-]*)?[^\n]*\n([\s\S]*?)```/g;
      let match;
      while ((match = fence.exec(raw))) {
        const info = String(match[1] || '').toLowerCase();
        const body = String(match[2] || '').trim();
        if (!body) continue;
        if (info.startsWith('openui') && looksLikeOpenUILang(body)) out.push(body);
        else if (!info && looksLikeOpenUILang(body) && /\b(Card|CardHeader)\s*\(/.test(body)) out.push(body);
      }
      if (!out.length && looksLikeOpenUILang(raw)) out.push(raw.trim());
      return out;
    };

    /** 把 OpenUI Lang 从要按 Markdown 渲染的文字里拿掉（卡片已画出，不再重复显示源码）。规则与 collectOpenUILang 一致。 */
    const stripOpenUILang = (text) => {
      const raw = String(text ?? '');
      if (!/```/.test(raw) && looksLikeOpenUILang(raw)) return '';
      let out = '';
      let last = 0;
      const fence = /```[ \t]*([A-Za-z][\w-]*)?[^\n]*\n([\s\S]*?)```/g;
      let match;
      while ((match = fence.exec(raw))) {
        const info = String(match[1] || '').toLowerCase();
        const body = String(match[2] || '').trim();
        const qualifies = Boolean(body) && ((info.startsWith('openui') && looksLikeOpenUILang(body)) || (!info && looksLikeOpenUILang(body) && /\b(Card|CardHeader)\s*\(/.test(body)));
        if (qualifies) { out += raw.slice(last, match.index); last = match.index + match[0].length; }
      }
      out += raw.slice(last);
      return out.trim();
    };

    // v=2：改了画框页（ResizeObserver 量高）后靠它绕过 max-age 缓存（静态路由对 html 已改 no-store）。
    const OPENUI_FRAME_URL = '/dsh-ai-panel/static?file=openui-frame.html&v=2';
    /** 提示词走 stdin 的 CLI 才装得下 47KB 官方 OpenUI 系统提示；hermes / openclaw 把它放 argv，装不下。 */
    const OPENUI_CLIS = new Set(['claude', 'codex', 'pi', 'opencode', 'mcode']);

    function OpenUIBlock({ lang, onAsk }) {
      const frameRef = React.useRef(null);
      const askRef = React.useRef(onAsk);
      askRef.current = onAsk;
      const [height, setHeight] = React.useState(320);
      const [note, setNote] = React.useState('');
      const [failed, setFailed] = React.useState('');
      const sendLang = React.useCallback(() => {
        const frame = frameRef.current;
        if (!frame || !frame.contentWindow) return;
        try { frame.contentWindow.postMessage({ source: 'ai-panel', type: 'openui:render', lang }, '*'); } catch (e) { /* frame not ready */ }
      }, [lang]);
      React.useEffect(() => {
        const onMessage = (event) => {
          const frame = frameRef.current;
          if (!frame || event.source !== frame.contentWindow) return;
          const data = event.data || {};
          if (data.source !== 'openui-frame') return;
          if (data.type === 'ready') { sendLang(); return; }
          if (data.type === 'height') { const value = Number(data.value) || 0; if (value > 0) setHeight(Math.max(64, Math.min(2400, value))); return; }
          if (data.type === 'error') { setFailed(String(data.message || 'OpenUI 渲染失败').slice(0, 400)); return; }
          if (data.type === 'action') {
            const payload = data.data || {};
            const text = typeof payload.humanFriendlyMessage === 'string' ? payload.humanFriendlyMessage.trim() : '';
            if (text && typeof askRef.current === 'function') {
              askRef.current(text);
              setNote('已把卡片回传的内容填进输入框 —— 按 Enter 发送（或先改一改）。');
            } else if (payload.type === 'open_url' && payload.params && typeof payload.params.url === 'string' && /^https?:\/\//i.test(payload.params.url)) {
              window.open(payload.params.url, '_blank', 'noopener,noreferrer');
            }
            return;
          }
        };
        window.addEventListener('message', onMessage);
        // 画框可能在监听器挂上之前就 ready 了：再补推一次（late ready 也会触发渲染）。
        const retry = setTimeout(sendLang, 900);
        return () => { window.removeEventListener('message', onMessage); clearTimeout(retry); };
      }, [sendLang]);
      return h('div', { className: 'ap-openui' },
        failed ? h('div', { className: 'ap-openui-err' }, `OpenUI 渲染失败：${failed}`) : null,
        h('iframe', {
          ref: frameRef,
          className: 'ap-openui-frame',
          src: OPENUI_FRAME_URL,
          title: 'OpenUI 卡片',
          sandbox: 'allow-scripts',
          onLoad: sendLang,
          style: { height: `${height}px` },
        }),
        note ? h('div', { className: 'ap-openui-note' }, note) : null);
    }

    /** 产物清单：这次对话里提到的 + 工作目录里最近改过的（宿主只读扫描，按时间倒序）。 */
    function ArtifactDrawer({ cli, messages }) {
      const [state, setState] = React.useState({ loading: true, items: [], error: '' });
      const [zoom, setZoom] = React.useState('');
      const mentioned = React.useMemo(() => {
        const out = [];
        const seen = new Set();
        for (const message of messages || []) {
          if (message.role !== 'assistant') continue;
          for (const filePath of collectArtifactPaths(message.text || '')) {
            if (!seen.has(filePath)) { seen.add(filePath); out.push(filePath); }
          }
        }
        return out.slice(0, 40);
      }, [messages]);
      React.useEffect(() => {
        let alive = true;
        const fail = (reason) => { if (alive) setState({ loading: false, items: [], error: String(reason.message || reason) }); };
        const load = (root) => fetch(`/dsh-ai-panel/artifacts?root=${encodeURIComponent(root)}&limit=100`)
          .then((response) => response.json().catch(() => ({}))
            .then((data) => (response.ok ? data : Promise.reject(new Error(data.error || `HTTP ${response.status}`)))))
          .then((data) => { if (alive) setState({ loading: false, items: data.items || [], error: '' }); })
          .catch(fail);
        fetch('/dsh-ai-panel/health')
          .then((response) => response.json())
          .then((data) => {
            const cwd = (data.agents || []).find((agent) => agent.cli === cli)?.cwd || '';
            return cwd ? load(cwd) : Promise.reject(new Error('这一家还没有工作目录'));
          })
          .catch(fail);
        return () => { alive = false; };
      }, [cli]);
      const recent = state.items.filter((item) => !mentioned.includes(item.path)).slice(0, 40);
      return h('div', null,
        h('div', { className: 'ap-art-drawer-head' }, `这次对话提到的文件（${mentioned.length}）`),
        mentioned.length
          ? h('div', { className: 'ap-art-list' },
            mentioned.map((filePath) => h(ArtifactCard, { key: filePath, path: filePath, onZoom: setZoom, textPreview: true })))
          : h('div', { className: 'ap-art-drawer-head' }, '对话里还没有提到文件路径'),
        h('div', { className: 'ap-art-drawer-head' },
          state.loading ? '正在扫描工作目录…' : `工作目录里最近的产物（${recent.length}）`),
        state.error ? h('div', { className: 'ap-art-drawer-head' }, `读不到：${state.error}`) : null,
        recent.length
          ? h('div', { className: 'ap-art-list' },
            recent.map((item) => h(ArtifactCard, { key: item.path, path: item.path, onZoom: setZoom, textPreview: true })))
          : null,
        zoom ? h(ArtifactLightbox, { path: zoom, onClose: () => setZoom('') }) : null);
    }

    /**
     * Subscribe to a few fields of a conversation store.
     *
     * The panel used to subscribe to the whole snapshot, so every keystroke in the
     * box re-rendered the entire conversation behind it. Picking fields keeps the
     * snapshot identity stable while only the draft changes, which is what
     * useSyncExternalStore needs in order to skip the render.
     */
    function useStoreFields(store, fields) {
      const cache = React.useRef(null);
      const get = React.useCallback(() => {
        const current = store.get();
        const hit = cache.current;
        if (hit && hit.state === current) return hit.value;
        if (hit && fields.every((field) => hit.value[field] === current[field])) {
          hit.state = current;
          return hit.value;
        }
        const value = {};
        for (const field of fields) value[field] = current[field];
        cache.current = { state: current, value };
        return value;
      }, [store, fields]);
      return React.useSyncExternalStore(store.subscribe, get, get);
    }

    // Everything the panel draws, except the draft: the draft is read through
    // store.get() where it is needed, so typing never re-renders the conversation.
    const PANEL_FIELDS = ['messages', 'sessionId', 'busy', 'threads', 'activeKey', 'model', 'permission', 'thinking', 'queue'];
    const DRAFT_FIELDS = ['input'];
    const BUSY_FIELDS = ['busy'];

    /** The draft box on its own, so typing re-renders this and nothing else. */
    function DraftBox({ store, inputRef, onKeyDown, placeholder }) {
      const { input } = useStoreFields(store, DRAFT_FIELDS);
      return h('textarea', {
        ref: inputRef,
        className: 'ap-textarea',
        value: input,
        onChange: (event) => store.set({ input: event.target.value }),
        onKeyDown,
        rows: 2,
        placeholder,
      });
    }

    /** Send / stop: whether it is enabled depends on the draft. */
    function SendButton({ store, busy, hasAttachments, onSend, onStop }) {
      const { input } = useStoreFields(store, DRAFT_FIELDS);
      return h('button', {
        className: `ap-send${busy ? ' is-stop' : ''}`,
        onClick: busy ? onStop : onSend,
        disabled: !busy && !input.trim() && !hasAttachments,
        title: busy ? '停止这一轮' : '发送（Enter）',
      }, busy ? h('span', { className: 'ap-send-square' }) : h(QuietIcon, { name: 'arrowUp', size: 16 }));
    }

    /** 思维档位显示名：各 CLI 的原生取值不变（low/medium/…），只把界面文案换成中文。 */
    const THINKING_LABELS = {
      '': '跟随 CLI', none: '关', off: '关', minimal: '极简', low: '低', medium: '中',
      high: '高', xhigh: '超高', max: '最高', ultra: '极限',
    }
    const THINKING_HINTS = {
      '': '跟随 CLI 自己的配置（默认）',
      none: '不思考（none）', off: '关闭思考（off）', minimal: '极简（minimal）', low: '低（low）',
      medium: '中（medium）', high: '高（high）', xhigh: '超高（xhigh）', max: '最高（max）', ultra: '极限（ultra）',
    }
    const thinkingLabel = (value) => THINKING_LABELS[value] || String(value || '跟随 CLI')
    const thinkingHint = (value) => THINKING_HINTS[value] || `思考档位：${value}`

    /** 强度表盘小图标：指针随当前档位从左（最省）转到右（最强）。 */
    function EffortGauge({ fraction }) {
      const angle = -90 + Math.max(0, Math.min(1, Number(fraction) || 0)) * 180
      return h('svg', {
        className: 'ap-effort-gauge', viewBox: '0 0 24 24', width: 14, height: 14, 'aria-hidden': 'true', focusable: 'false',
      },
      h('path', { d: 'M4.5 16.5a7.5 7.5 0 0 1 15 0', fill: 'none', stroke: 'currentColor', strokeOpacity: 0.42, strokeWidth: 1.8, strokeLinecap: 'round' }),
      h('line', { x1: 12, y1: 16.5, x2: 12, y2: 8.4, stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', transform: `rotate(${angle} 12 16.5)` }),
      h('circle', { cx: 12, cy: 16.5, r: 1.7, fill: 'currentColor' }))
    }

    /**
     * 思维模式（参考 OpenClaw WebUI 的 effort slider）：
     * 触发按钮紧跟在模型下拉后面，只显示当前档位；点开后在 body 上浮出一块强度面板——
     * 一条带刻度点与渐变填充的滑杆，拖动时标题实时预览档位，松手（change）才写入 thinking。
     * 取值仍是各 CLI 原生档位（low/medium/…），'' 表示跟随 CLI 配置。
     */
    function ThinkPicker({ thinking, options, onChange }) {
      const triggerRef = React.useRef(null)
      const rangeRef = React.useRef(null)
      const [open, setOpen] = React.useState(false)
      const [anchor, setAnchor] = React.useState(null)
      const [preview, setPreview] = React.useState(null)
      const [dragging, setDragging] = React.useState(false)
      const optionsKey = (options || []).join('|')
      const values = React.useMemo(() => {
        const list = ['', ...(options || [])]
        // 旧配置里存过的档位不在当前清单里时也保留，不能让用户看不见它。
        if (thinking && !list.includes(thinking)) list.push(thinking)
        return list
      }, [optionsKey, thinking])
      const committed = Math.max(0, values.indexOf(thinking))
      const shown = preview === null ? committed : Math.max(0, Math.min(values.length - 1, preview))
      const fraction = values.length > 1 ? shown / (values.length - 1) : 0
      const shownValue = values[shown] ?? ''
      const previewing = preview !== null && preview !== committed

      const close = React.useCallback((refocus) => {
        setOpen(false)
        setPreview(null)
        setDragging(false)
        if (refocus) { try { triggerRef.current && triggerRef.current.focus() } catch { /* best effort */ } }
      }, [])

      const toggle = () => {
        if (open) { close(false); return }
        const node = triggerRef.current
        if (!node) return
        const rect = node.getBoundingClientRect()
        const width = Math.min(300, Math.max(200, window.innerWidth - 16))
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
        // 面板约 128px 高：上方放得下就往上开，否则往下开；输入框在底部时默认往上。
        const above = rect.top >= 150
        setAnchor(above
          ? { left, bottom: window.innerHeight - rect.top + 8 }
          : { left, top: rect.bottom + 8 })
        setPreview(null)
        setDragging(false)
        setOpen(true)
      }

      React.useEffect(() => {
        if (!open) return undefined
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          close(true)
        }
        const onPointer = (event) => {
          const target = event.target
          if (target?.closest?.('.ap-effort-pop')) return
          if (triggerRef.current && triggerRef.current.contains?.(target)) return
          close(false)
        }
        window.addEventListener('keydown', onKey, true)
        window.addEventListener('mousedown', onPointer, true)
        return () => {
          window.removeEventListener('keydown', onKey, true)
          window.removeEventListener('mousedown', onPointer, true)
        }
      }, [open, close])

      // 档位被外部改动（换席位、别的标签页）时，清掉旧的预览状态。
      React.useEffect(() => { setPreview(null); setDragging(false) }, [thinking, optionsKey])

      // 打开后把焦点放到滑杆上：键盘 ←/→/Home/End 可直接调档，Esc 关闭并回到触发按钮。
      React.useEffect(() => {
        if (!open || !anchor) return undefined
        const id = setTimeout(() => {
          try { rangeRef.current && rangeRef.current.focus({ preventScroll: true }) } catch { /* best effort */ }
        }, 0)
        return () => clearTimeout(id)
      }, [open, anchor])

      const commit = (index) => {
        const next = values[Math.max(0, Math.min(values.length - 1, index))]
        setPreview(null)
        setDragging(false)
        if (next !== undefined && next !== thinking) onChange(next)
      }
      const slider = open && anchor
        ? toBody(h('div', {
          className: 'ap-effort-pop',
          role: 'dialog',
          'aria-label': '思维强度',
          style: anchor,
        },
        h('div', { className: 'ap-effort-head' },
          h('span', { className: 'ap-effort-title' }, '思维强度'),
          h('span', { className: `ap-effort-value${previewing ? ' is-preview' : ''}`, title: thinkingHint(shownValue) }, thinkingLabel(shownValue))),
        h('div', { className: `ap-effort-slider${dragging ? ' is-dragging' : ''}`, style: { '--ap-effort-fill': String(fraction) } },
          h('div', { className: 'ap-effort-track', 'aria-hidden': 'true' }, h('div', { className: 'ap-effort-fill' })),
          h('div', { className: 'ap-effort-dots', 'aria-hidden': 'true' },
            values.map((value, index) => h('span', { key: value || '__d0', className: `ap-effort-dot${index <= shown ? ' is-on' : ''}` }))),
          h('input', {
            ref: rangeRef,
            type: 'range',
            className: 'ap-effort-range',
            min: 0,
            max: values.length - 1,
            step: 1,
            value: shown,
            'aria-label': '思维强度',
            'aria-valuetext': thinkingLabel(shownValue),
            onChange: (event) => setPreview(Number(event.target.value)),
            onPointerDown: () => setDragging(true),
            onPointerUp: (event) => commit(Number(event.currentTarget.value)),
            onPointerCancel: () => { setDragging(false); setPreview(null) },
            onLostPointerCapture: () => setDragging(false),
            onKeyUp: (event) => { if (/^(Arrow|Home|End|Page)/.test(event.key)) commit(Number(event.currentTarget.value)) },
            onBlur: (event) => commit(Number(event.currentTarget.value)),
          })),
        h('div', { className: 'ap-effort-hint' }, '左右拖动调节强度，松手生效')))
        : null

      return h(React.Fragment, null,
        h('button', {
          ref: triggerRef,
          type: 'button',
          className: `ap-effort-trigger${open ? ' is-open' : ''}${thinking ? ' is-set' : ''}`,
          onClick: toggle,
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          title: '思维强度：点击展开滑杆选择（跟随 CLI＝用这一席自己的默认档位）',
        },
        h(EffortGauge, { fraction }),
        h('span', { className: 'ap-effort-trigger-key' }, '思维'),
        h('span', { className: 'ap-effort-trigger-val' }, thinkingLabel(thinking)),
        h('span', { className: 'ap-effort-trigger-caret', 'aria-hidden': 'true' }, h(QuietIcon, { name: 'chevronDown', size: 12 }))),
        slider)
    }

    const FEISHU_UI_SEATS = new Set(['claude', 'codex', 'pi', 'opencode', 'mcode']);
    const FEISHU_STATE_TEXT = {
      connected: '已连接', connecting: '正在连接…', reconnecting: '连接中断，正在重连…',
      error: '连接出错', incomplete: '请填写 App ID 和 App Secret', disabled: '未启用', stopped: '已停止',
    };

    /**
     * 每席右上角「飞书」配置抽屉。参考 DSH-IM 的机器人卡片，但只服务派塔台自己的会话：
     * 飞书入站回复同时写共享线程；电脑端消息不外发飞书。配置走本机 /dsh-ai-panel/im，
     * App Secret 只提交、不回显。
     */
    function FeishuConfigDrawer({ cli, onClose }) {
      const [seat, setSeat] = React.useState(null);
      const [form, setForm] = React.useState({ appId: '', appSecret: '', allowed: '', allowGroups: false, approvalMode: 'ask' });
      const [notice, setNotice] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const load = React.useCallback(async (init) => {
        try {
          const response = await fetch('/dsh-ai-panel/im');
          const data = await response.json();
          const next = data?.seats?.[cli];
          if (!next) return;
          setSeat(next);
          if (init) {
            setForm({
              appId: next.appId || '',
              appSecret: '',
              allowed: (next.allowedOpenIds || []).join('\n'),
              allowGroups: Boolean(next.allowGroups),
              approvalMode: next.approvalMode === 'full' ? 'full' : 'ask',
            });
          }
        } catch (error) {
          if (init) setNotice(`读取配置失败：${String((error && error.message) || error)}`);
        }
      }, [cli]);
      React.useEffect(() => {
        let alive = true;
        void load(true);
        const timer = setInterval(() => { if (alive && !document.hidden) void load(false); }, 1800);
        return () => { alive = false; clearInterval(timer); };
      }, [load]);
      const post = async (payload) => {
        setBusy(true);
        setNotice('');
        try {
          const response = await fetch('/dsh-ai-panel/im', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ cli, ...payload }),
          });
          const data = await response.json();
          if (!data.ok) { setNotice(`操作失败：${data.error || '未知错误'}`); return null; }
          const next = data?.seats?.[cli];
          if (next) setSeat(next);
          return data;
        } catch (error) {
          setNotice(`操作失败：${String((error && error.message) || error)}`);
          return null;
        } finally {
          setBusy(false);
        }
      };
      const save = async () => {
        const data = await post({
          action: 'save',
          enabled: true,
          appId: form.appId.trim(),
          appSecret: form.appSecret,
          allowedOpenIds: form.allowed.split(/[\s,;，；]+/).map((item) => item.trim()).filter(Boolean),
          allowGroups: Boolean(form.allowGroups),
          ...(cli === 'claude' ? { approvalMode: form.approvalMode === 'full' ? 'full' : 'ask' } : {}),
        });
        if (data?.ok) {
          setForm((prev) => ({ ...prev, appSecret: '' }));
          setNotice('已保存，正在启动飞书长连接…（状态会自动刷新）');
        }
      };
      const disable = async () => {
        const data = await post({ action: 'disable' });
        if (data?.ok) setNotice('已停用飞书接入；会话记录与电脑端内容不受影响。');
      };
      const saveApprovalMode = async () => {
        const mode = form.approvalMode === 'full' ? 'full' : 'ask';
        const data = await post({ action: 'save', approvalMode: mode });
        if (data?.ok) {
          setNotice(mode === 'full'
            ? '已保存：之后飞书发来的 Claude 消息将全部放行，不再询问。'
            : '已保存：之后飞书发来的 Claude 消息将逐次审批并发送审批卡片。');
          await load(false);
        }
      };
      const clear = async () => {
        const data = await post({ action: 'clear' });
        if (data?.ok) {
          setForm({ appId: '', appSecret: '', allowed: '', allowGroups: false, approvalMode: 'ask' });
          setNotice('已清空飞书凭据与白名单；已有会话记录仍保留在本地。');
        }
      };
      const provision = seat?.provisioning || null;
      const provisionState = provision?.state || '';
      const provisionPurpose = provision?.purpose || 'create';
      const isTypingRepair = provisionPurpose === 'typing-repair';
      React.useEffect(() => {
        if (provisionState !== 'succeeded') return;
        setForm((prev) => ({
          ...prev,
          appId: seat?.appId || prev.appId,
          appSecret: '',
          allowed: (seat?.allowedOpenIds || []).join('\n'),
        }));
        setNotice(isTypingRepair
          ? '扫码成功：飞书应用权限已更新，正在重连飞书…'
          : '扫码成功：飞书应用已创建并保存，正在启动长连接…（状态会自动刷新）');
      }, [provisionState, provisionPurpose, seat?.appId]);
      const startQr = async (action = 'qr-start') => {
        setNotice('');
        const data = await post({ action });
        if (data?.ok) setNotice(action === 'qr-repair-typing' ? '正在向飞书申请权限升级二维码…' : '正在向飞书申请授权二维码…');
      };
      const cancelQr = async () => {
        const data = await post({ action: 'qr-cancel' });
        if (data?.ok) setNotice('已取消扫码。');
      };
      const state = seat?.state || 'disabled';
      const stateText = FEISHU_STATE_TEXT[state] || state;
      const tone = state === 'connected' ? 'var(--ap-good,#4ade80)'
        : (state === 'error' || state === 'incomplete') ? 'var(--ap-err,#f87171)'
          : (state === 'connecting' || state === 'reconnecting') ? 'var(--ap-warn,#fbbf24)'
            : 'var(--dsw-text-muted,#64748b)';
      const muted = 'var(--dsw-text-muted,#94a3b8)';
      const secondary = 'var(--dsw-text-secondary,#cbd5e1)';
      const seatName = label(cli);
      const isClaudeSeat = cli === 'claude';
      // 飞书抽屉是五个席位共用的：通用提示不提某一个席位；只有当前席位的权限说明才点名自己。
      const permissionHint = isClaudeSeat
        ? '提示：Claude 的审批卡片需要应用开通「卡片回传交互」回调。若发消息后收不到审批按钮，请点下方「扫码补开飞书权限」并确认一次。'
        : `提示：${seatName} 的飞书消息按直接放行执行，无需审批卡片。如果输入提示没有显示或需要补齐应用权限，可点下方「扫码补开飞书权限」并确认一次。`;
      const permissionNote = '权限说明：飞书通道只响应白名单用户；这里的权限只影响之后的飞书回合，电脑端所选权限档位不受影响。' + (isClaudeSeat
        ? ' Claude 的「每次审批」模式下，遇到需要审批的工具会发「允许一次 / 拒绝 / 全部允许」审批卡片给白名单用户；「全部允许」只放行当前 Claude 会话后续审批，新会话或重启派塔台后恢复逐次确认。可在上方「Claude 审批方式」切到「全部放行」不再询问。'
        : ` 当前 ${seatName} 席位在飞书端按「直接放行」执行工具，不会弹出审批卡片，也不会等待人工点确认；该席位暂无可切换的审批方式。`);
      const field = { display: 'flex', flexDirection: 'column', gap: 4, marginTop: 10 };
      const input = {
        background: 'var(--dsw-bg-input,rgba(127,127,127,.12))',
        color: 'var(--dsw-text-primary,#e2e8f0)',
        border: '1px solid var(--dsw-border,rgba(127,127,127,.3))',
        borderRadius: 8, padding: '7px 9px', fontSize: 12.5, outline: 'none', boxSizing: 'border-box',
      };
      const qrIcon = h('svg', { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('rect', { x: 3, y: 3, width: 7, height: 7, rx: 1 }),
        h('rect', { x: 14, y: 3, width: 7, height: 7, rx: 1 }),
        h('rect', { x: 3, y: 14, width: 7, height: 7, rx: 1 }),
        h('path', { d: 'M14 14h3v3h-3zM20 14v3M17 20h4M14 20h0' }));
      // 大号主按钮：整行铺满、54px 高、飞书蓝渐变 + 发光阴影，让「扫码」成为唯一视觉焦点。
      const qrButton = (labelText, action, badge) => h('button', {
        type: 'button', disabled: busy, title: labelText,
        style: {
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, width: '100%', minHeight: 54,
          padding: '14px 22px', border: 'none', borderRadius: 14,
          cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.65 : 1,
          background: 'linear-gradient(135deg,#3370ff 0%,#4f8bff 55%,#22b8f0 100%)',
          color: '#fff', fontSize: 16, fontWeight: 700, letterSpacing: '.3px',
          boxShadow: '0 10px 26px rgba(51,112,255,.38), inset 0 1px 0 rgba(255,255,255,.28)',
          transition: 'transform .15s ease, box-shadow .15s ease',
        },
        onClick: () => { void startQr(action); },
      }, qrIcon, h('span', null, busy ? '正在准备二维码…' : labelText),
      badge ? h('span', { style: { fontSize: 11.5, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: 'rgba(255,255,255,.22)' } }, badge) : null);
      return h('div', {
        style: { position: 'fixed', inset: 0, zIndex: 1200, background: 'rgba(2,6,23,.62)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 18 },
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose?.(); },
      },
      h('div', {
        role: 'dialog', 'aria-label': `${label(cli)} 飞书接入`,
        style: {
          width: 'min(600px, 100%)', maxHeight: '90vh', overflow: 'auto',
          background: 'var(--dsw-bg-surface,#1b2330)', color: 'var(--dsw-text-primary,#e2e8f0)',
          border: '1px solid rgba(96,165,250,.28)', borderRadius: 20,
          boxShadow: '0 30px 90px rgba(0,0,0,.55), 0 0 0 1px rgba(255,255,255,.03) inset', boxSizing: 'border-box',
        },
      },
      // 顶部渐变头图区：席位图标 + 标题 + 连接状态胶囊
      h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 12, padding: '20px 22px 18px', background: 'linear-gradient(135deg,rgba(51,112,255,.24),rgba(34,184,240,.09) 58%,transparent)', borderBottom: '1px solid var(--dsw-border,rgba(127,127,127,.2))' } },
        h('div', { style: { width: 44, height: 44, borderRadius: 13, background: 'linear-gradient(135deg,#3370ff,#22b8f0)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 8px 20px rgba(51,112,255,.4)', flex: '0 0 auto' } },
          h('img', { src: iconUrl(cli), alt: '', width: 26, height: 26, style: { borderRadius: 7 } })),
        h('div', { style: { flex: 1, minWidth: 0 } },
          h('div', { style: { fontSize: 10.5, fontWeight: 700, letterSpacing: '1.4px', color: 'var(--ap-info,#60a5fa)' } }, 'FEISHU · 飞书接入'),
          h('div', { style: { fontSize: 19, fontWeight: 700, marginTop: 3, lineHeight: 1.3, letterSpacing: '.2px' } }, `${label(cli)} 连接飞书`),
          h('div', { style: { marginTop: 7, display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: tone, padding: '3px 10px', borderRadius: 999, background: 'rgba(127,127,127,.14)', border: `1px solid ${tone}` } },
            h('span', { style: { width: 7, height: 7, borderRadius: '50%', background: tone, display: 'inline-block', boxShadow: state === 'connected' ? '0 0 8px var(--ap-good,#4ade80)' : 'none' } }), stateText)),
        h('button', { type: 'button', className: 'ap-chip', onClick: onClose, title: '关闭', style: { flex: '0 0 auto' } }, '关闭')),
      h('div', { style: { padding: '16px 22px 20px' } },
        // 卖点卡：三句话说清「为什么接飞书」
        h('div', { style: { padding: '14px 16px', borderRadius: 16, background: 'linear-gradient(135deg,rgba(51,112,255,.16),rgba(34,184,240,.06))', border: '1px solid rgba(96,165,250,.3)' } },
          h('div', { style: { fontSize: 14.5, fontWeight: 700, letterSpacing: '.2px' } }, '在飞书里，接着和你的 AI 助手对话'),
          h('div', { style: { marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8 } },
            ...['消息同步到派塔台', '始终同一会话', '电脑端消息不外发'].map((text) => h('span', { key: text, style: { fontSize: 12, fontWeight: 600, color: 'var(--ap-info-chip,#bfdbfe)', padding: '5px 11px', borderRadius: 999, background: 'rgba(51,112,255,.16)', border: '1px solid rgba(96,165,250,.26)' } }, `✓ ${text}`))),
          h('div', { style: { marginTop: 10, fontSize: 11.5, color: muted, lineHeight: 1.7 } },
            '飞书发来的消息由这个席位回答，回复发回飞书并在派塔台留档；同一个飞书聊天永远沿用同一条会话与同一个 CLI 会话，不会每轮新开。')),
        seat?.lastError ? h('div', { style: { marginTop: 10, padding: '9px 12px', borderRadius: 10, background: 'rgba(248,113,113,.08)', border: '1px solid rgba(248,113,113,.28)', color: 'var(--ap-err,#fca5a5)', fontSize: 12, whiteSpace: 'pre-wrap', lineHeight: 1.6 } }, `最近错误：${seat.lastError}`) : null,
        cli === 'claude'
          ? h('div', { style: { marginTop: 12, padding: '12px 14px', borderRadius: 14, background: 'rgba(51,112,255,.08)', border: '1px solid rgba(96,165,250,.28)' } },
            h('div', { style: { fontWeight: 700, fontSize: 13, color: 'var(--ap-info-strong,#93c5fd)' } }, 'Claude 审批方式'),
            h('div', { style: { fontSize: 11.5, color: muted, marginTop: 3, lineHeight: 1.65 } },
              '决定飞书发来的 Claude 消息遇到需要授权的工具时怎么处理。默认「每次审批」，设置后保存即生效，只影响之后的飞书回合。'),
            h('div', { style: { display: 'flex', gap: 8, marginTop: 9, alignItems: 'center', flexWrap: 'wrap' } },
              h('select', {
                className: 'ap-approval-mode',
                style: {
                  ...input, flex: '1 1 240px', minWidth: 0, cursor: 'pointer',
                  background: 'var(--dsw-specific-input-major,#151b23)', backgroundColor: 'var(--dsw-specific-input-major,#151b23)', color: 'var(--dsw-text-primary,#e2e8f0)',
                },
                value: form.approvalMode,
                onChange: (event) => setForm((prev) => ({ ...prev, approvalMode: event.target.value === 'full' ? 'full' : 'ask' })),
                title: 'Claude 飞书审批方式',
              },
              h('option', { value: 'ask', style: { background: 'var(--dsw-specific-input-major,#151b23)', backgroundColor: 'var(--dsw-specific-input-major,#151b23)', color: 'var(--dsw-text-primary,#e2e8f0)' } }, '每次审批（发送审批卡片，可点全部允许）'),
              h('option', { value: 'full', style: { background: 'var(--dsw-specific-input-major,#151b23)', backgroundColor: 'var(--dsw-specific-input-major,#151b23)', color: 'var(--dsw-text-primary,#e2e8f0)' } }, '全部放行（不再询问，慎用）')),
              h('button', {
                type: 'button', className: 'btn', disabled: busy || !seat?.configured,
                title: seat?.configured ? '保存后立即对后续飞书回合生效' : '请先完成飞书连接',
                onClick: () => { void saveApprovalMode(); },
              }, form.approvalMode === (seat?.approvalMode === 'full' ? 'full' : 'ask') ? '审批方式已保存' : '保存审批方式')),
            h('div', { style: { fontSize: 11.5, color: 'var(--ap-warn,#fbbf24)', marginTop: 6, lineHeight: 1.65 } },
              form.approvalMode === 'full'
                ? '全部放行：飞书发来的 Claude 消息执行工具时不再询问。只对白名单用户生效，Claude 的敏感文件/发布命令拒绝清单仍保留；新开会话也不会再问。'
                : '每次审批：需要授权时会发带「允许一次 / 拒绝 / 全部允许」的卡片；全部允许只放行当前这条 Claude 会话，新会话或重启后恢复逐次确认。'))
          : h('div', { style: { marginTop: 12, padding: '12px 14px', borderRadius: 14, background: 'rgba(127,127,127,.08)', border: '1px solid rgba(127,127,127,.28)' } },
            h('div', { style: { fontWeight: 700, fontSize: 13, color: 'var(--ap-info-strong,#93c5fd)' } }, `${seatName} 飞书执行方式`),
            h('div', { style: { fontSize: 11.5, color: muted, marginTop: 3, lineHeight: 1.65 } },
              '这个席位采用直接放行档，飞书发来的消息执行工具时会直接继续，不会发审批卡片，因此也不会因等审批而超时。'),
            h('div', { style: { marginTop: 8, display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--ap-good,#4ade80)', padding: '4px 10px', borderRadius: 999, background: 'rgba(74,222,128,.12)', border: '1px solid rgba(74,222,128,.32)' } },
              '直接放行 · 无需审批卡片'),
            h('div', { style: { fontSize: 11.5, color: 'var(--ap-warn,#fbbf24)', marginTop: 6, lineHeight: 1.65 } },
              '只对白名单用户生效；该席位目前暂未接入逐次审批卡片，没有可切换的审批方式。')),
        (seat?.configured && seat?.enabled && !seat?.typingPermission && !(provision && isTypingRepair))
          ? h('div', { style: { marginTop: 12, padding: '13px 15px', borderRadius: 14, background: 'linear-gradient(135deg,rgba(251,191,36,.13),rgba(251,146,60,.05))', border: '1px solid rgba(251,191,36,.36)', fontSize: 12, lineHeight: 1.65, color: secondary } },
            h('div', { style: { fontWeight: 700, fontSize: 13, color: 'var(--ap-warn,#fbbf24)' } }, '「敲键盘的小黄人」输入提示尚未开通'),
            h('div', { style: { marginTop: 3 } }, '当前飞书应用缺少「消息表情回复」权限，飞书收到你的消息时无法亮起输入提示。扫码补开权限即可，不会新建机器人，也不会更换现有会话。'),
            h('div', { style: { marginTop: 10 } }, qrButton('扫码补开飞书权限', 'qr-repair-typing', '一键开通')))
          : null,
        // 核心：扫码接入区。主按钮 54px 高、整行铺满；二维码放大到 220px。
        (() => {
          if (!provision) {
            return h('div', { style: { marginTop: 16 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 9 } },
                h('span', { style: { fontSize: 12, fontWeight: 700, color: 'var(--ap-info,#60a5fa)', letterSpacing: '.6px' } }, '推荐接入方式'),
                h('span', { style: { flex: 1, height: 1, background: 'var(--dsw-border,rgba(127,127,127,.22))' } })),
              qrButton(seat?.configured ? '重新扫码创建机器人' : '用飞书扫码创建机器人', 'qr-start', '推荐'),
              h('div', { style: { fontSize: 12, color: secondary, marginTop: 9, lineHeight: 1.7, textAlign: 'center' } },
                '免填 App ID / Secret · 手机飞书确认后自动创建机器人、开通权限并连接'),
              seat?.configured
                ? h('div', { style: { fontSize: 11.5, color: muted, marginTop: 5, lineHeight: 1.6, textAlign: 'center' } },
                  '注意：会新建一个飞书应用并替换当前席位已保存的凭据；现有会话记录不受影响。')
                : null);
          }
          if (provisionState === 'succeeded') {
            return h('div', { style: { marginTop: 14, padding: '13px 15px', borderRadius: 14, background: 'rgba(74,222,128,.1)', border: '1px solid rgba(74,222,128,.38)', fontSize: 13, fontWeight: 600, color: 'var(--ap-good,#4ade80)', lineHeight: 1.65 } },
              isTypingRepair ? '✓ 飞书应用权限已更新：输入提示等权限生效后将自动重连。' : '✓ 扫码成功：飞书应用已创建并保存，正在连接机器人…');
          }
          if (provisionState === 'cancelled' || provisionState === 'expired' || provisionState === 'denied' || provisionState === 'error') {
            const reason = provision.error || (provisionState === 'expired' ? '二维码已过期，请重新生成。' : provisionState === 'cancelled' ? '已取消扫码。' : '扫码接入失败，请重试。');
            return h('div', { style: { marginTop: 14, padding: '14px 15px', borderRadius: 14, background: 'rgba(248,113,113,.07)', border: '1px solid rgba(248,113,113,.28)' } },
              h('div', { style: { fontSize: 12.5, color: provisionState === 'cancelled' ? secondary : 'var(--ap-err,#fca5a5)', lineHeight: 1.65, marginBottom: 11 } }, reason),
              qrButton('重新生成二维码', isTypingRepair ? 'qr-repair-typing' : 'qr-start'));
          }
          return h('div', { style: { marginTop: 14, padding: '16px', borderRadius: 16, background: 'linear-gradient(135deg,rgba(51,112,255,.16),rgba(34,184,240,.07))', border: '1px solid rgba(96,165,250,.4)', boxShadow: '0 12px 30px rgba(51,112,255,.14)' } },
            h('div', { style: { display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' } },
              provision.qrCodeDataUrl
                ? h('img', { src: provision.qrCodeDataUrl, alt: isTypingRepair ? '飞书扫码开通输入提示权限二维码' : '飞书扫码创建机器人二维码', width: 220, height: 220, style: { width: 220, height: 220, background: '#fff', borderRadius: 14, padding: 8, display: 'block', flex: '0 0 auto', boxSizing: 'border-box', boxShadow: '0 8px 24px rgba(0,0,0,.28)' } })
                : h('div', { style: { width: 220, height: 220, borderRadius: 14, border: '1px dashed rgba(96,165,250,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12.5, color: muted, flex: '0 0 auto', textAlign: 'center', padding: 12, boxSizing: 'border-box', background: 'rgba(127,127,127,.06)' } }, '正在生成二维码…'),
              h('div', { style: { flex: '1 1 200px', minWidth: 180, fontSize: 12.5, lineHeight: 1.75 } },
                h('div', { style: { fontWeight: 700, fontSize: 15, color: 'var(--ap-info,#60a5fa)', lineHeight: 1.45 } },
                  provisionState === 'saving' ? (isTypingRepair ? '已确认授权，正在更新应用权限…' : '已确认授权，正在保存并连接…')
                    : provisionState === 'starting' ? (isTypingRepair ? '正在向飞书申请权限升级二维码…' : '正在向飞书申请授权二维码…')
                      : provisionState === 'qr_ready' ? (isTypingRepair ? '请用飞书 App 扫码，为现有机器人补开飞书权限' : '请用飞书 App 扫码创建机器人')
                        : '二维码已就绪，等待在飞书里扫码并确认授权…'),
                provision.remainingSeconds
                  ? h('div', { style: { color: muted, marginTop: 3 } }, `二维码有效期约 ${Math.floor(provision.remainingSeconds / 60)} 分 ${provision.remainingSeconds % 60} 秒`)
                  : null,
                provision.verificationUrl
                  ? h('div', { style: { marginTop: 3 } }, h('a', { href: provision.verificationUrl, target: '_blank', rel: 'noopener noreferrer', style: { color: 'var(--ap-accent)', fontWeight: 500 } }, '在浏览器打开授权页 →'))
                  : null,
                h('div', { style: { color: secondary, marginTop: 6 } },
                  isTypingRepair
                    ? '用飞书 App 扫一扫并在手机上确认，为当前机器人补开消息表情回复、卡片回传等应用权限；不会新建应用、不会更换机器人。确认后这里会自动重连。'
                    : '用飞书 App 扫一扫，在手机上确认创建；飞书会自动创建自建应用、开启机器人并预填权限与消息事件，确认后这里自动保存凭据并连接。'),
                h('div', { style: { marginTop: 10 } }, h('button', { type: 'button', className: 'btn', disabled: busy, onClick: cancelQr }, '取消扫码')))));
        })(),
        // 次要入口折叠：不再和扫码按钮抢注意力
        h('details', { style: { marginTop: 18, paddingTop: 14, borderTop: '1px dashed var(--dsw-border,rgba(127,127,127,.28))' } },
          h('summary', { style: { cursor: 'pointer', fontSize: 12.5, fontWeight: 600, color: secondary, outline: 'none', userSelect: 'none' } }, '已有飞书应用？手动填写凭据'),
          h('div', { style: { fontSize: 11.5, color: muted, marginTop: 7, lineHeight: 1.65 } },
            '适合已在飞书开放平台建好机器人并拿到 App ID / App Secret 的情况。需开启机器人能力、长连接事件订阅 im.message.receive_v1、机器人发消息权限并发布版本。'),
          h('label', { style: field },
            h('span', { style: { fontSize: 12, color: secondary } }, 'App ID'),
            h('input', {
              style: input, value: form.appId, placeholder: 'cli_xxxxxxxxxxxxxxxx', autoComplete: 'off', spellCheck: false,
              onChange: (event) => setForm((prev) => ({ ...prev, appId: event.target.value })),
            })),
          h('label', { style: field },
            h('span', { style: { fontSize: 12, color: secondary } }, `App Secret${seat?.hasSecret ? '（已保存；留空表示不变）' : ''}`),
            h('input', {
              style: input, type: 'password', value: form.appSecret,
              placeholder: seat?.hasSecret ? '已保存，不显示；如需更换请粘贴新值' : '飞书应用 App Secret',
              autoComplete: 'new-password', spellCheck: false,
              onChange: (event) => setForm((prev) => ({ ...prev, appSecret: event.target.value })),
            })),
          h('label', { style: field },
            h('span', { style: { fontSize: 12, color: secondary } }, '允许的用户 open_id（每行一个，可留空）'),
            h('textarea', {
              style: { ...input, minHeight: 58, resize: 'vertical', fontFamily: 'ui-monospace,Consolas,monospace' },
              value: form.allowed, placeholder: '留空：第一个给这个机器人发消息的人自动成为主人',
              onChange: (event) => setForm((prev) => ({ ...prev, allowed: event.target.value })),
            })),
          h('label', { style: { ...field, flexDirection: 'row', alignItems: 'center', gap: 8, fontSize: 12 } },
            h('input', { type: 'checkbox', checked: form.allowGroups, onChange: (event) => setForm((prev) => ({ ...prev, allowGroups: event.target.checked })) }),
            '也接收群聊里 @ 机器人的消息（默认关闭，仅私聊）'),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 } },
            h('button', { type: 'button', className: 'btn pri', disabled: busy, onClick: save }, busy ? '处理中…' : '保存并连接'))),
        h('div', { style: { marginTop: 12, padding: '8px 12px', borderRadius: 8, background: 'rgba(127,127,127,.08)', border: '1px solid var(--dsw-border,rgba(127,127,127,.26))', fontSize: 12, color: secondary, lineHeight: 1.6 } },
          notice || permissionHint),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 14 } },
          h('button', { type: 'button', className: 'btn', disabled: busy, onClick: () => { setNotice(''); void load(false); } }, '刷新状态'),
          seat?.configured
            ? h('button', { type: 'button', className: 'btn', disabled: busy, onClick: () => { void startQr('qr-repair-typing'); }, title: '为现有飞书应用补开消息表情回复、卡片回传交互等应用权限' }, '扫码补开飞书权限')
            : null,
          h('button', { type: 'button', className: 'btn', disabled: busy || !seat?.configured, onClick: disable }, '停用'),
          h('button', { type: 'button', className: 'btn danger', disabled: busy || !seat?.configured, onClick: clear }, '清空凭据'),
          h('span', { style: { marginLeft: 'auto', fontSize: 11.5, color: muted } }, `${seat?.enabled ? '已启用' : '未启用'} · 飞书会话 ${seat?.threadCount ?? 0} 条${seat?.lastEventAt ? ` · 最近消息 ${timeAgo(seat.lastEventAt)}` : ''}`)),
        h('div', { style: { marginTop: 12, paddingTop: 11, borderTop: '1px dashed var(--dsw-border,rgba(127,127,127,.28))', fontSize: 11.5, color: muted, lineHeight: 1.7 } },
          '已绑定的飞书会话会出现在本面板「历史」里并带「飞书」徽标；在电脑端点开同一条会话即可接着聊，用的是同一个 CLI 会话。App Secret 只保存在这台电脑上，不会回显。'),
        h('div', { style: { marginTop: 6, fontSize: 11.5, color: 'var(--ap-warn,#fbbf24)', lineHeight: 1.7 } },
          permissionNote))
      ));
    }

    function Panel({ cli }) {
      const store = STORES[cli];
      const state = useStoreFields(store, PANEL_FIELDS);
      const { messages, sessionId, busy, threads, activeKey, model, permission, thinking, queue } = state;
      const scrollRef = React.useRef(null);
      const inputRef = React.useRef(null);
      const abortRef = React.useRef(null);
      const [showHistory, setShowHistory] = React.useState(false);
      const [disk, setDisk] = React.useState(null);
      const [historyError, setHistoryError] = React.useState('');
      const [models, setModels] = React.useState({ current: null, options: [], source: '' });
      const [customModel, setCustomModel] = React.useState(false);
      // The conversation list lives in the right rail, so it starts open — the user
      // asked for it to be there, not hidden behind a toggle.
      const [showTerm, setShowTerm] = React.useState(false);
      // ★ 2026-12-20：Codex 的对话与终端是同一个线程的两个入口。
      //   终端里聊完切回对话、或者外部终端用同一 CODEX_HOME 聊了同一线程时，
      //   自动把 CLI rollout 里新增的轮次拉进对话（不要求用户手点「同步到对话」）。
      //   终端打开或本面板正在跑一轮时不拉，避免半截消息/自己和自己抢。
      React.useEffect(() => {
        if (cli !== 'codex' || !sessionId || busy || showTerm) return undefined;
        let stopped = false;
        let timer = null;
        const pull = async () => {
          try {
            const response = await fetch(`/dsh-ai-panel/session?cli=codex&id=${encodeURIComponent(sessionId)}`);
            if (!response.ok) return;
            const data = await response.json();
            if (stopped || !Array.isArray(data.messages)) return;
            store.patchThread((thread) => (thread.sessionId === sessionId
              ? mergeTranscriptMessages(thread, data.messages)
              : thread));
          } catch { /* transient: next tick retries */ }
        };
        void pull();
        timer = setInterval(() => {
          if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void pull();
        }, 2500);
        return () => { stopped = true; clearInterval(timer); };
      }, [cli, sessionId, busy, showTerm]);
      // 体检 (health check): one click answers "why can't I use that agent" —
      // missing binary, wrong path, or a workdir that no longer exists.
      const [showHealth, setShowHealth] = React.useState(false);
      // 顶栏「更多」菜单：飞书 / 导出 / 体检 / 高级设置 收进一个入口，顶栏不再是一排同权重按钮。
      const [showMore, setShowMore] = React.useState(false);
      React.useEffect(() => {
        if (!showMore) return undefined;
        const onDown = (event) => {
          const target = event && event.target;
          if (target && typeof target.closest === 'function' && target.closest('.ap-menu, .ap-chip-more')) return;
          setShowMore(false);
        };
        const onKey = (event) => { if (event && event.key === 'Escape') setShowMore(false); };
        document.addEventListener('mousedown', onDown, true);
        document.addEventListener('keydown', onKey, true);
        return () => { document.removeEventListener('mousedown', onDown, true); document.removeEventListener('keydown', onKey, true); };
      }, [showMore]);
      const [health, setHealth] = React.useState(null);
      // 每个接入飞书的席位右上角的配置抽屉（只对五个席位显示，Hermes/OpenClaw 用官方插件）
      const [showFeishu, setShowFeishu] = React.useState(false);
      // 七席有没有新版（只读提示；与侧栏行尾的 ↑ 共用同一份轮询结果）
      const updates = React.useSyncExternalStore(UPDATE_HUB.subscribe, UPDATE_HUB.get, UPDATE_HUB.get);
      // 产物：这次对话交回来的文件 + 工作目录里最近改过的文件，点开就能看
      const [showArts, setShowArts] = React.useState(false);
      // L2：定时任务与「主动汇报」收件箱
      const [bots, setBots] = React.useState({ jobs: [], inbox: [] });
      // L3：角色与记忆
      const [personas, setPersonas] = React.useState({});
      const loadPersonas = () => fetch('/dsh-ai-panel/persona')
        .then((response) => response.json())
        .then((data) => setPersonas(data.personas || {}))
        .catch(() => {});
      const savePersona = (patch) => fetch('/dsh-ai-panel/persona', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cli, ...patch }),
      }).then((response) => response.json()).then((data) => {
        if (data.personas) setPersonas(data.personas);
      }).catch(() => {});
      const selfPersona = personas[cli] || {};
      const seenInbox = React.useRef(new Set());
      const inboxPrimed = React.useRef(false);
      const loadBots = () => fetch('/dsh-ai-panel/bots')
        .then((response) => response.json())
        .then((data) => {
          const inbox = data.inbox || [];
          setBots({ jobs: data.jobs || [], inbox });
          // 主动汇报进对话流：第一次加载只登记不追加（否则重挂面板会重复塞）；
          // 之后同一条 cli 的新汇报，直接变成一条带「主动汇报」标记的消息。
          for (const item of [...inbox].reverse()) {
            const key = `${item.id}@${item.at}`;
            if (seenInbox.current.has(key)) continue;
            seenInbox.current.add(key);
            if (!inboxPrimed.current || item.cli !== cli) continue;
            store.patchThread((thread) => ({
              ...thread,
              messages: [...thread.messages, {
                role: 'assistant',
                done: true,
                proactive: true,
                text: item.text || '（没有输出）',
                cost: null,
              }],
            }));
          }
          inboxPrimed.current = true;
        })
        .catch(() => {});
      const postBots = (payload) => fetch('/dsh-ai-panel/bots', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }).then((response) => response.json()).then((data) => {
        if (data.ok && data.jobs) setBots((prev) => ({ ...prev, jobs: data.jobs }));
        else loadBots();
        return data;
      }).catch(() => null);
      // L1「状态可见」：面板活着就一直轻量轮询（不带 --version），点开时再补版本。
      // 这样不用打开体检也能在 chip 上看到「有人在干活 / 有人挂了」。
      React.useEffect(() => {
        let stop = false;
        const load = async (probe) => {
          try {
            const response = await fetch(`/dsh-ai-panel/health${probe ? '?probe=1' : ''}`);
            const data = await response.json();
            if (stop) return;
            setHealth((prev) => {
              const before = prev?.agents || [];
              const agents = (data.agents || []).map((agent) => ({
                ...agent,
                version: agent.version ?? before.find((old) => old.cli === agent.cli)?.version ?? null,
              }));
              return { agents };
            });
          } catch (error) {
            if (!stop) setHealth((prev) => ({ agents: prev?.agents || [], error: String((error && error.message) || error) }));
          }
        };
        void load(false);
        void loadBots();
        void loadPersonas();
        const timer = setInterval(() => { void load(false); void loadBots(); }, 8000);
        return () => { stop = true; clearInterval(timer); };
      }, []);
      const toggleHealth = () => {
        const next = !showHealth;
        setShowHealth(next);
        if (next) {
          fetch('/dsh-ai-panel/health?probe=1')
            .then((response) => response.json())
            .then((data) => setHealth((prev) => ({ agents: (data.agents || []).map((agent) => ({
              ...agent,
              version: agent.version ?? prev?.agents?.find((old) => old.cli === agent.cli)?.version ?? null,
            })) })))
            .catch(() => {});
        }
      };
      /** Chip badge: someone working (blue) or someone broken (red) — visible closed. */
      const healthBadge = (() => {
        const agents = health?.agents || [];
        if (!agents.length) return '';
        if (agents.some((agent) => agent.bot?.state === 'working')) return ' work';
        if (agents.some((agent) => !agent.exists || agent.bot?.lastError)) return ' bad';
        return '';
      })();
      // 总览首页：第一次进来先看「各家各擅长什么、现在能不能用」，点卡片才进对话。
      const HOME_KEY = 'dsh-ai-panel:home-seen';
      const [showHome, setShowHome] = React.useState(() => {
        try { return localStorage.getItem(HOME_KEY) !== '1' } catch { return false }
      });
      const [homeHint, setHomeHint] = React.useState('');
      const closeHome = () => {
        setShowHome(false);
        setHomeHint('');
        try { localStorage.setItem(HOME_KEY, '1') } catch { /* no storage */ }
      };
      const goAgent = (target) => {
        if (target === cli) { closeHome(); return; }
        // 面板内没有导航 API：找到左侧那一行的图标，点它一下（宿主把点击接到 selectPanel）。
        const node = document.querySelector(`.ap-side[data-ap-cli="${target}"]`);
        const clickable = node?.closest('button,[role="button"],a') || node?.parentElement;
        if (clickable && typeof clickable.click === 'function') { closeHome(); clickable.click(); return; }
        setHomeHint(`没能自动切换，请点左侧的「${label(target)}」图标进入`);
      };
      // 新手首屏不该被一屏「模型/权限/会话 id/成本」砸脸：右栏默认收起，
      // 叫「高级设置」；老手点一次就记住（localStorage 里存 on/off）。
      const [showRail, setShowRail] = React.useState(() => {
        try { return localStorage.getItem('dsh-ai-panel:rail') === 'on' } catch { return false }
      });
      const toggleRail = () => setShowRail((value) => {
        const next = !value;
        try { localStorage.setItem('dsh-ai-panel:rail', next ? 'on' : 'off') } catch { /* no storage */ }
        return next;
      });
      // The content column is the user's to size: drag the grip, and we remember.
      const WIDTH_KEY = 'dsh-ai-panel:content-width';
      const [contentWidth, setContentWidth] = React.useState(() => {
        let saved = NaN;
        try { saved = Number(localStorage.getItem(WIDTH_KEY)) } catch { /* no storage */ }
        if (Number.isFinite(saved) && saved >= 560) return saved;
        // Fall back to the host's own content width so the two columns line up.
        try {
          const host = getComputedStyle(document.documentElement).getPropertyValue('--dsh-chat-content-width').trim();
          const px = Number.parseFloat(host);
          if (Number.isFinite(px) && px >= 560) return Math.round(px);
        } catch { /* ignore */ }
        return 912;
      });
      const [dragging, setDragging] = React.useState(false);
      const startResize = (event, side) => {
        event.preventDefault();
        // The content column lives inside .ap-body-wrap (the left column), NOT the
        // whole panel: the rail takes the right side. Measuring against the panel
        // would put the column half a rail off centre, which is exactly the bug.
        const wrap = event.currentTarget.parentElement;
        if (!wrap) return;
        const rect = wrap.getBoundingClientRect();
        const center = rect.left + rect.width / 2;
        const maxWidth = Math.max(560, rect.width - 60);
        const grip = event.currentTarget;
        try { grip.setPointerCapture(event.pointerId) } catch { /* ignore */ }
        setDragging(true);
        const onMove = (moveEvent) => {
          // --ap-content is the column width *including* its 16px gutters.
          const wanted = Math.round(2 * (center - moveEvent.clientX)) + 32;
          setContentWidth(Math.min(maxWidth + 32, Math.max(560, wanted)));
        };
        const onUp = () => {
          setDragging(false);
          grip.removeEventListener('pointermove', onMove);
          grip.removeEventListener('pointerup', onUp);
          grip.removeEventListener('pointercancel', onUp);
          setContentWidth((width) => {
            try { localStorage.setItem(WIDTH_KEY, String(width)) } catch { /* no storage */ }
            return width;
          });
        };
        // Pointer capture keeps the drag alive even when the cursor leaves the strip.
        grip.addEventListener('pointermove', onMove);
        grip.addEventListener('pointerup', onUp);
        grip.addEventListener('pointercancel', onUp);
      };
      const [attachments, setAttachments] = React.useState([]);
      const fileRef = React.useRef(null);
      // 「＋」菜单：位置在点开那一刻按按钮的位置算好（默认往上开，贴左边）。
      const [plusOpen, setPlusOpen] = React.useState(false);
      const [plusAnchor, setPlusAnchor] = React.useState(null);
      const plusRef = React.useRef(null);
      const togglePlus = () => {
        if (plusOpen) { setPlusOpen(false); return; }
        const node = plusRef.current;
        if (!node) return;
        const rect = node.getBoundingClientRect();
        setPlusAnchor({
          above: rect.top >= 320 || rect.top >= window.innerHeight - rect.bottom,
          left: Math.max(8, Math.min(rect.left, window.innerWidth - 316)),
          top: rect.bottom + 6,
          bottom: window.innerHeight - rect.top + 6,
        });
        setPlusOpen(true);
      };

      const pickFiles = () => fileRef.current?.click();
      const onFiles = async (event) => {
        const files = [...(event.target.files || [])];
        event.target.value = '';
        for (const file of files.slice(0, 3)) {
          try {
            if (file.type.startsWith('image/')) {
              const dataUrl = await shrinkImage(file);
              setAttachments((list) => [...list, { id: `${Date.now()}-${file.name}`, name: file.name, dataUrl }].slice(-4));
            } else if (file.type.startsWith('video/')) {
              const frames = await videoFrames(file);
              setAttachments((list) => [...list, ...frames.map((dataUrl, index) => ({
                id: `${Date.now()}-${index}-${file.name}`,
                name: `${file.name} · 第 ${index + 1} 帧`,
                dataUrl,
              }))].slice(-4));
            } else {
              setModelNote(`${file.name}：只支持图片或视频`);
            }
          } catch (error) {
            setModelNote(`${file.name}：${String(error?.message || error)}`);
          }
        }
      };
      const [modelNote, setModelNote] = React.useState('');
      // 刷新/重开面板时若服务端还在跑，会把 busy 接回来；但接回来的这一轮
      // 没有本页的 fetch 读取器，进程结束后 finally 不会执行 —— 必须自己轮询
      // 服务端把 busy 清掉，否则会永远显示「还在工作」并挡住 Codex 自动同步。
      const [restoredRunning, setRestoredRunning] = React.useState(false);
      // ★ 2026-12-28：刷新 / 别的标签页留下的待发队列要能自己续发。先用 modelsLoaded
      // 确认已拿到服务端 running 状态再动队列；drainingRef 防同一页重入。
      const [modelsLoaded, setModelsLoaded] = React.useState(false);
      const drainingRef = React.useRef(false);
      // Follow the bottom only while the reader is already there; never yank the
      // view away from text someone is reading.
      const stickRef = React.useRef(true);
      const [showJump, setShowJump] = React.useState(false);

      // Show the model this CLI is really configured with, instead of a blank box.
      React.useEffect(() => {
        let alive = true;
        setModelsLoaded(false);
        fetch(`/dsh-ai-panel/models?cli=${cli}`)
          .then((res) => res.json())
          .then((data) => {
            if (!alive || !data.ok) return;
            // 刷新页面不会打断正在跑的这一轮（服务端已经不再因断开而杀进程），
            // 所以要把「它还在跑」接回来：发送键变「停止」，用户随时能真的停。
            if (data.running && data.running.running) {
              STORES[cli].set({ busy: true });
              setRestoredRunning(true);
              setModelNote(`上一轮还在跑（已 ${data.running.seconds} 秒）——点发送键可以停止它`);
            } else {
              setRestoredRunning(false);
            }
            // An old host does not know a newer agent and answers as if it were
            // claude (models, icon, history). Listing another CLI's models here
            // would be a lie, so the box says so instead.
            setModels({
              current: data.current ?? null,
              options: data.options ?? [],
              source: data.source ?? '',
              stale: Boolean(data.cli) && data.cli !== cli,
            });
            // ★ 2026-12-17「pi 为什么不能选择模型」：localStorage 里存着的「本轮临时模型」若是旧通道名
            //   （路由改造前选过的 minimax-cn/MiniMax-M4 之类），它已不在当前 router/* 清单里 ——
            //   渲染时会被当成「自定义模型」显示成输入框，把下拉框顶掉。清单到了就把它作废、回到下拉。
            //   只在「带斜杠的 provider 前缀已经不在清单里」时清，手打的自定义模型名不受影响。
            const options = Array.isArray(data.options) ? data.options : [];
            const chosen = String(STORES[cli].get().model || '').trim();
            const providerOf = (name) => (name.includes('/') ? name.slice(0, name.indexOf('/')) : '');
            const knownProviders = new Set(options.map(providerOf).filter(Boolean));
            if (chosen && chosen !== data.current && !options.includes(chosen)
              && providerOf(chosen) && knownProviders.size > 0 && !knownProviders.has(providerOf(chosen))) {
              STORES[cli].set({ model: '' });
              setModelNote(`之前的临时模型「${chosen}」已不在可选清单里，已回到默认（${data.current || 'CLI 默认'}）—— 下拉里可以重新选。`);
            }
          })
          .catch(() => { /* the box still accepts a manual name */ })
          .finally(() => { if (alive) setModelsLoaded(true); });
        return () => { alive = false; };
      }, [cli]);

      // 接管来的「上一轮还在跑」：每 2.5 秒问一次服务端，进程结束就把 busy 放下。
      React.useEffect(() => {
        if (!restoredRunning) return undefined;
        let alive = true;
        let timer = null;
        const check = async () => {
          if (!alive) return;
          try {
            const res = await fetch(`/dsh-ai-panel/models?cli=${cli}`);
            const data = await res.json();
            if (!alive) return;
            if (data.ok && !(data.running && data.running.running)) {
              setRestoredRunning(false);
              STORES[cli].set({ busy: false });
              setModelNote((prev) => (prev.startsWith('上一轮还在跑') ? '' : prev));
              void BUSY_HUB.tick?.();
              return;
            }
          } catch { /* host asleep: keep polling */ }
          timer = setTimeout(check, 2500);
        };
        timer = setTimeout(check, 2500);
        return () => { alive = false; if (timer) clearTimeout(timer); };
      }, [cli, restoredRunning]);

      // busy 已经落下时，别让旧的「上一轮还在跑」提示赖在输入框上。
      React.useEffect(() => {
        if (!busy) setModelNote((prev) => (prev.startsWith('上一轮还在跑') ? '' : prev));
      }, [busy]);

      // Only follow new output when the reader is already at the bottom.
      React.useEffect(() => {
        const node = scrollRef.current;
        if (node && stickRef.current) node.scrollTop = node.scrollHeight;
      }, [messages]);

      // 右侧「提问刻度」（用户要求）：一列横杠，每根代表他的一次提问，点一下跳过去。
      const userTurns = React.useMemo(
        () => messages
          .map((message, index) => ({ message, index }))
          .filter((item) => item.message.role === 'user'),
        [messages],
      );
      const [tickAt, setTickAt] = React.useState(0);

      const onBodyScroll = () => {
        const node = scrollRef.current;
        if (!node) return;
        const atBottom = node.scrollHeight - node.scrollTop - node.clientHeight < 32;
        stickRef.current = atBottom;
        setShowJump((previous) => (previous === !atBottom ? previous : !atBottom));
        // 右侧刻度：当前阅读位置落在哪一次提问上
        const marks = node.querySelectorAll('[data-user="1"]');
        if (marks.length) {
          const top = node.getBoundingClientRect().top;
          let at = 0;
          marks.forEach((mark, k) => {
            if (mark.getBoundingClientRect().top - top <= 96) at = k;
          });
          setTickAt(at);
        }
      };

      /** 点右侧某根横杠 → 跳到那一次提问（滚到顶，留一点余量）。 */
      const jumpToUser = (k) => {
        const node = scrollRef.current;
        if (!node) return;
        const mark = node.querySelectorAll('[data-user="1"]')[k];
        stickRef.current = false;
        setTickAt(k);
        if (mark) mark.scrollIntoView({ block: 'start', behavior: 'smooth' });
      };

      const jumpToBottom = () => {
        const node = scrollRef.current;
        stickRef.current = true;
        setShowJump(false);
        if (node) node.scrollTop = node.scrollHeight;
      };

      // The panel exists to receive a task: focus the box the moment it opens.
      React.useEffect(() => {
        if (inputRef.current) inputRef.current.focus();
      }, []);

      // Claude Code keeps transcripts on disk; list them the first time the
      // history drawer opens, so older CLI sessions are reachable too.
      const openHistory = () => {
        const next = !showHistory;
        setShowHistory(next);
        if (!next || cli !== 'claude' || disk !== null) return;
        setDisk('loading');
        setHistoryError('');
        fetch(`/dsh-ai-panel/history?cli=${cli}`)
          .then((res) => res.json())
          .then((data) => {
            if (!data.ok) throw new Error(data.error || '读取历史失败');
            setDisk({ sessions: data.sessions ?? [], note: data.note ?? '' });
          })
          // Keep `disk` null so reopening the drawer retries instead of caching the failure.
          .catch((error) => { setDisk(null); setHistoryError(String(error.message || error)); });
      };

      const openDiskSession = async (entry) => {
        setHistoryError('');
        try {
          const res = await fetch(`/dsh-ai-panel/session?cli=${cli}&id=${encodeURIComponent(entry.id)}`);
          const data = await res.json();
          if (!data.ok) throw new Error(data.error || '载入失败');
          store.addThread({
            ...newThread(entry.id, entry.title),
            messages: (data.messages ?? []).map((message) => normalizeReplyMessage({ ...message, done: true })),
          });
          setShowHistory(false);
        } catch (error) {
          setHistoryError(String(error.message || error));
        }
      };

      const patchLast = (fn) => store.patchThread((thread) => {
        const next = thread.messages.slice();
        const index = next.length - 1;
        if (index >= 0) next[index] = fn(next[index]);
        return { ...thread, messages: next };
      });

      /** A panel-side command's answer: a short pair of bubbles, never sent to the CLI. */
      const pushNote = (text, note) => {
        if (!note) return;
        store.patchThread((thread) => ({
          ...thread,
          messages: [
            ...thread.messages,
            { role: 'user', text, tools: [] },
            { role: 'assistant', text: note, tools: [], done: true },
          ],
        }));
      };

      /** Answer the CLI's permission question: it is parked until this lands. */
      const decideApproval = (id, choice) => {
        const decision = choice === true ? 'allow' : choice === false ? 'deny'
          : (choice === 'allow_all' || choice === 'allow' || choice === 'deny' ? choice : 'deny');
        patchLast((message) => ({
          ...message,
          approvals: (message.approvals || []).map((item) => (item.id === id
            ? { ...item, decided: decision }
            : item)),
        }));
        fetch('/dsh-ai-panel/approve', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id, decision }),
        }).catch(() => {});
      };

      /**
       * 停止这一轮。★ 断开连接本身已经不代表停止了（浏览器刷新 / 网络抖动都会
       * 断），所以先明确告诉服务端「是用户在点停止」，再断开这一条流。
       */
      const stop = () => {
        fetch('/dsh-ai-panel/stop', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ cli }),
        }).catch(() => {});
        const controller = abortRef.current;
        abortRef.current = null;
        if (controller) controller.abort();
        store.set({ busy: false });
        setRestoredRunning(false);
        setModelNote((prev) => (prev.startsWith('上一轮还在跑') ? '' : prev));
        patchLast((message) => normalizeReplyMessage({ ...message, error: message.error || '已停止', done: true }));
        void BUSY_HUB.tick?.();
      };

      /** Save the open conversation as Markdown. */
      const exportThread = () => {
        const active = threads.find((thread) => thread.key === activeKey) ?? threads[0];
        const lines = [
          `# ${threadTitle(active)}`,
          '',
          `- CLI：${label(cli)}`,
          `- 会话 id：${active.sessionId || '（未建立）'}`,
          `- 更新时间：${new Date(active.updatedAt).toLocaleString()}`,
          '',
        ];
        for (const message of active.messages) {
          lines.push(`## ${message.role === 'user' ? '我' : label(cli)}`);
          if (message.tools && message.tools.length > 0) {
            for (const tool of message.tools) lines.push(`> ▸ ${toolLabel(tool)}`);
            lines.push('');
          }
          if (message.diffs && message.diffs.length > 0) {
            for (const diff of message.diffs) lines.push(`> 改动：${diff.path || '（未报告文件名）'}`);
            lines.push('');
          }
          if (message.thinking) lines.push('> 思考', ...String(message.thinking).split('\n').map((line) => `> ${line}`), '');
          lines.push(message.text || '', '');
          if (message.replyIssue) {
            const issue = message.replyIssue;
            lines.push(`> ⚠ ${issue.title || '模型输出异常'}`, `> ${issue.message || ''}`, `> ${issue.hint || ''}`, '');
          }
          if (message.error) lines.push(`> 错误：${message.error}`, '');
          if (message.cost) lines.push(`成本 ${formatUsd(message.cost)}`, '');
        }
        const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `${cli}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.md`;
        anchor.click();
        URL.revokeObjectURL(url);
      };

      /** Total spend recorded in this conversation, if the CLI reported any. */
      const totalCost = (list) => list.reduce((sum, message) => sum + (Number(message.cost) || 0), 0);

      const HELP_TEXT = [
        '/new      新建对话',
        '/history  打开历史（含 Claude 磁盘会话）',
        '/export   导出当前对话为 Markdown',
        '/model    查看当前模型',
        '/model <名字>  本次临时换模型；/model default 还原',
        '/default <名字> 写进 CLI 配置，成为长期默认',
        '/openui <问题>   这一轮让模型用 OpenUI 卡片回答（试点；claude / codex / pi / opencode / mcode）',
        '/cost     本会话累计成本',
        '/stop     停止正在运行的这一轮',
        '/help     显示这份清单',
      ].join('\n');

      /**
       * Panel-side slash commands: they run locally and never reach the CLI,
       * which is how the panel offers actions the non-interactive mode cannot.
       */
      const runCommand = (raw) => {
        const parts = raw.slice(1).trim().split(/\s+/);
        const name = (parts.shift() || '').toLowerCase();
        const arg = parts.join(' ').trim();
        if (!name) return null;
        if (name === 'help' || name === '?') return HELP_TEXT;
        if (name === 'new') { store.startThread(); setShowHistory(false); return '已新建对话。';
        }
        if (name === 'history' || name === 'resume') { setShowHistory(true); return null; }
        if (name === 'export') { exportThread(); return '已导出当前对话（Markdown）。'; }
        if (name === 'clear') { store.set({ input: '' }); return null; }
        if (name === 'stop') {
          if (!busy) return '当前没有在运行的回合。';
          stop();
          return '已停止。';
        }
        if (name === 'cost') {
          const sum = totalCost(messages);
          return sum > 0
            ? `本会话累计成本 ${formatUsd(sum)}（${messages.length} 条消息）`
            : '这个 CLI 还没回报成本（Codex 不提供逐轮成本）。';
        }
        if (name === 'model') {
          if (!arg) {
            return `当前模型：${models.current || 'CLI 默认'}`
              + (model ? `\n本次临时覆盖为：${model}` : '\n未覆盖（用 CLI 配置里的模型）');
          }
          if (arg === 'default' || arg === 'clear') {
            store.set({ model: '' });
            return `已清除临时覆盖，回到 ${models.current || 'CLI 默认'}。`;
          }
          store.set({ model: arg });
          return `本次临时使用 ${arg}（不影响 CLI 配置）。`;
        }
        if (name === 'default') {
          if (!arg) return '用法：/default <模型名>，例如 /default MiniMax-M3.1-Flash';
          writeDefaultModel(arg);
          return `正在把 ${arg} 写进 ${label(cli)} 的配置…`;
        }
        if (name === 'openui') {
          // 2026-12-16 试点：卡片回答。命令本身不发给 CLI —— 改成一次特殊发送（openui 标记），
          // 服务端会给提示词接上官方的 openui-lang 系统提示，模型只回 OpenUI Lang，前端画成卡片。
          if (!arg) return '用法：/openui <问题> —— 这一轮让模型用 OpenUI 卡片回答（例如 /openui 给我看看模型路由的状态卡片）';
          if (!OPENUI_CLIS.has(cli)) {
            return `${label(cli)} 这一轮用不了 OpenUI 卡片模式：它把提示词放命令行参数里，Windows 命令行装不下官方的 47KB 系统提示。换 claude / codex / pi / opencode / mcode 试试。`;
          }
          send({ text: arg, openui: true, display: `/openui ${arg}` });
          return null;
        }
        return `未知命令 /${name}。输入 /help 查看可用命令。`;
      };

      /** Turn the CLI's thread-lock error into something actionable. */
      const noteWriterConflict = (text) => {
        const raw = String(text ?? '');
        if (!/already has an active writer/i.test(raw)) return raw;
        // ★ 2026-12-20：绝不能因为撞锁就清掉 sessionId / 另开新会话——那会把
        //   同一个 Codex 会话硬拆成两半，终端与对话再也同步不起来。保留线程，
        //   把真实原因说清楚：另一个 Codex 客户端（通常是终端页签）正在写它。
        return '这个 Codex 会话正被另一个 Codex 客户端占用（多半是开着的终端页签，或外部终端里的 codex resume）。请先退出那个终端/等它这一轮结束再重试；记录都还在同一个会话里，不会另开新会话。';
      };

      /** Drop one queued message. */
      const dropQueued = (id) => {
        store.set({ queue: (store.get().queue || []).filter((item) => item.id !== id) });
      };
      /** Push a queued message into the running turn when the CLI can take it. */
      const promoteQueued = async (item) => {
        try {
          const res = await fetch('/dsh-ai-panel/steer', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ cli, text: item.text }),
          });
          const data = await res.json().catch(() => ({}));
          if (data?.ok) {
            dropQueued(item.id);
            setModelNote('已插进正在运行的那一轮，它会先做完当前步骤再按这条调整');
            return;
          }
        } catch { /* fall back to the head of the queue */ }
        const rest = (store.get().queue || []).filter((entry) => entry.id !== item.id);
        store.set({ queue: [item, ...rest] });
        setModelNote(`${label(cli)} 这一轮不能中途插话，已提到队首，结束立刻发`);
      };

      const send = async (override) => {
        const current = STORES[cli].get();
        const text = override ? String(override.text ?? '') : String(current.input || '').trim();
        const openuiMode = Boolean(override && override.openui);
        const shownText = override && override.display ? String(override.display) : text;
        const pictures = override ? (override.pictures || []) : attachments.map((item) => item.dataUrl);
        if (!text && !pictures.length) return;
        // While a CLI is running, a new message waits in the queue instead of
        // fighting for the same process. The queue lives in the store so it
        // survives switching to another agent's panel and coming back.
        if (current.busy) {
          const next = [...(current.queue || []), { id: `${Date.now()}-${text.slice(0, 12)}`, text, pictures }].slice(-20);
          setAttachments([]);
          store.set({ input: '', queue: next });
          setModelNote(`已排队 ${next.length} 条，这一轮结束自动接着发`);
          return;
        }
        // Slash commands are handled here; the CLI never sees them.
        if (text.startsWith('/')) {
          const note = runCommand(text);
          store.set({ input: '' });
          pushNote(text, note);
          return;
        }
        // An image-only turn still needs an instruction for the model.
        const prompt = text || '请查看附件，并说明你看到了什么、有什么值得注意的地方。';
        const history = current.messages
          .filter((message) => message.text)
          .map((message) => ({ role: message.role, text: message.text }));
        const sessionId = current.sessionId;
        store.set({ busy: true, input: '' });
        setAttachments([]);
        setModelNote('');
        store.patchThread((thread) => ({
          ...thread,
          title: thread.title || shownText.slice(0, 80),
          messages: [
            ...thread.messages,
            { id: makeMessageId('u'), role: 'user', text: shownText, tools: [], images: pictures, origin: 'desktop', ts: Date.now() },
            { id: makeMessageId('a'), role: 'assistant', text: '', tools: [], error: '', done: false, startedAt: Date.now(), origin: 'desktop', ts: Date.now() },
          ],
        }));

        let sawDone = false;
        // ★ 2026-12-28：服务端每 15 秒发一条 ': ping' 注释帧，读循环每个 chunk 都会读到。
        // 45 秒（3 个心跳周期）一个字节都没有 ⇒ 浏览器↔面板的连接很可能断了/卡住；
        // 明确告诉用户，而不是让界面无限沉默地转圈。任务可能仍在后台运行，不强杀。
        let stallTimer = null;
        const STALL_NOTE = '已 45 秒没收到面板服务的心跳，连接可能中断——可以点停止；任务本身可能仍在后台运行';
        const clearStallTimer = () => { if (stallTimer) { clearTimeout(stallTimer); stallTimer = null; } };
        const armStallTimer = () => {
          clearStallTimer();
          stallTimer = setTimeout(() => { setModelNote(STALL_NOTE); }, 45000);
        };
        try {
          const controller = new AbortController();
          abortRef.current = controller;
          const res = await fetch('/dsh-ai-panel/chat', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              cli,
              prompt,
              openui: openuiMode || undefined,
              sessionId,
              history,
              model: current.model.trim() || undefined,
              permission: current.permission || undefined,
              thinking: thinking || undefined,
              images: pictures.length ? pictures : undefined,
            }),
            signal: controller.signal,
          });
          if (!res.ok || !res.body) {
            const detail = await res.text().catch(() => '');
            throw new Error(`HTTP ${res.status} ${detail.slice(0, 200)}`);
          }
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          armStallTimer();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            armStallTimer();
            setModelNote((prev) => (prev === STALL_NOTE ? '' : prev));
            buffer += decoder.decode(value, { stream: true });
            let index;
            while ((index = buffer.indexOf('\n\n')) >= 0) {
              const frame = buffer.slice(0, index).trim();
              buffer = buffer.slice(index + 2);
              if (!frame.startsWith('data:')) continue;
              let event;
              try { event = JSON.parse(frame.slice(5).trim()); } catch { continue; }
              // An empty id is the server saying "this session can no longer be resumed"
              // (mcode: the working directory changed, or it archived the session) —
              // forget it so the next send starts a fresh one.
              if (event.kind === 'session') store.patchThread((thread) => ({ ...thread, sessionId: event.id || null }));
              else if (event.kind === 'text') patchLast((message) => {
                // 服务端已统一拦截异常正文；这里再挡住迟到 chunk 与极端超长。
                if (message.replyIssue) return message;
                const text = message.text ? `${message.text}\n\n${event.text}` : event.text;
                if (text.length > REPLY_GUARD_LIMITS.maxReplyChars) {
                  return {
                    ...message, text: '',
                    replyIssue: makeUiReplyIssue('REPLY_TOO_LONG', text.length, {
                      preview: `${text.slice(0, 1400)}\n\n…（中间未展开）…\n\n${text.slice(-500)}`,
                    }),
                  };
                }
                return { ...message, text };
              });
              else if (event.kind === 'tool') patchLast((message) => ({
                ...message,
                tools: [...(message.tools || []), { name: event.name, detail: event.detail, args: event.args }],
              }));
              else if (event.kind === 'thinking') patchLast((message) => ({
                ...message,
                thinking: ((message.thinking || '') + (message.thinking ? '\n\n' : '') + event.text).slice(-8000),
              }));
              else if (event.kind === 'diff') patchLast((message) => ({
                ...message,
                diffs: [...(message.diffs || []), { path: event.path, before: event.before, after: event.after, patch: event.patch }],
              }));
              else if (event.kind === 'notice') patchLast((message) => ({ ...message, notices: [...(message.notices || []), String(event.text || '')].slice(-6) }));
              // The CLI is asking for permission (it parks its tool call until we
              // answer). Push a card; the click POSTs the verdict back.
              else if (event.kind === 'approval') patchLast((message) => ({
                ...message,
                approvals: [...(message.approvals || []), {
                  id: event.id, tool: event.tool, detail: event.detail, args: event.args, decided: null,
                }].slice(-12),
              }));
              else if (event.kind === 'approval-end') patchLast((message) => ({
                ...message,
                approvals: (message.approvals || []).map((item) => {
                  if (item.id !== event.id) return item;
                  if (event.auto) return { ...item, decided: 'auto' };
                  // 本地点击已经显示更精确的结果（尤其「全部允许」），不要被服务器回执改回普通允许。
                  if (item.decided === 'allow' || item.decided === 'allow_all' || item.decided === 'deny') return item;
                  return { ...item, decided: event.allow ? 'allow' : (event.timedOut ? 'timeout' : 'deny') };
                }),
              }));
              else if (event.kind === 'output-guard') patchLast((message) => ({
                ...message,
                // 之前流出的片段由服务端明确撤回；工具过程/报错/产物仍保留。
                text: '',
                replyIssue: event.issue && typeof event.issue === 'object'
                  ? event.issue
                  : makeUiReplyIssue('REPLY_INCOMPLETE', 0),
              }));
              else if (event.kind === 'error') patchLast((message) => ({ ...message, error: noteWriterConflict(event.text) }));
              else if (event.kind === 'result') patchLast((message) => ({
                ...message,
                cost: event.cost,
                turns: event.turns ?? message.turns,
                usage: event.usage ?? message.usage,
              }));
              else if (event.kind === 'usage') patchLast((message) => ({ ...message, usage: event.usage }));
              // 本轮产物：服务端按 mtime 在这一轮新写/改过的文件里挑的卡片（点开即看）。
              else if (event.kind === 'artifacts') patchLast((message) => ({
                ...message,
                artifacts: (Array.isArray(event.items) ? event.items : [])
                  .filter((item) => item && typeof item.path === 'string')
                  .slice(0, 12),
              }));
              else if (event.kind === 'done') {
                sawDone = true;
                patchLast((message) => ({ ...message, done: true, endedAt: Date.now() }));
              }
            }
          }
          if (!sawDone) patchLast((message) => ({
            ...message,
            error: message.error || '连接提前中断，这一轮没有收到完成确认',
          }));
        } catch (error) {
          const aborted = Boolean(error) && error.name === 'AbortError';
          patchLast((message) => ({
            ...message,
            error: aborted ? (message.error || '已停止') : noteWriterConflict(error && error.message ? error.message : error),
            done: true,
          }));
        } finally {
          abortRef.current = null;
          clearStallTimer();
          store.set({ busy: false });
          setRestoredRunning(false);
          // ★ 2026-12-27：正常流结束后再套一次本地保护（异常超长/重复可能来自旧服务端）；
          // 断线、点停止或服务端报错时则把已经显示的半成品藏起，明确标为未完成。
          patchLast((message) => normalizeReplyMessage({ ...message, done: true }));
          // ★ 2026-12-28：续发统一交给 drainQueue()（带发送权与服务端对账；刷新/多标签也走它）。
          if (!(STORES[cli].get().queue || []).length) {
            setModelNote((prev) => (prev.startsWith('上一轮还在跑') || prev === STALL_NOTE ? '' : prev));
          }
          void drainQueue().catch(() => {});
          void BUSY_HUB.tick?.();
        }
      };

      /**
       * ★ 2026-12-28：待发队列的「谁在发 / 发下一条」统一入口。
       * 以前只有 send() 的 finally 会取下一条：刷新、关掉那个标签页之后，队列就卡在
       * localStorage 里没人续发；多标签各发各的还会被服务端以「上一轮还在跑」拒绝。
       * 现在任何空闲时刻都走这里：localStorage 发送权（两个标签同时抢时最后写入者赢，
       * 等 70ms 再读确认）+ 服务端 /models 的 running 对账，两个保险共同决定只让一个发。
       */
      const QUEUE_CLAIM_KEY = `dsh-ai-panel-claim:${cli}`;
      const CLAIM_TTL_MS = 15000;
      const readQueueClaim = () => {
        try { return JSON.parse(window.localStorage.getItem(QUEUE_CLAIM_KEY) || 'null'); } catch { return null; }
      };
      const releaseQueueClaim = () => {
        const claim = readQueueClaim();
        if (claim && claim.tab === PANEL_TAB_ID) {
          try { window.localStorage.removeItem(QUEUE_CLAIM_KEY); } catch { /* ignore */ }
        }
      };
      const drainQueue = async () => {
        if (drainingRef.current) return;
        const initial = STORES[cli].get();
        if (initial.busy || !(initial.queue || []).length) return;
        drainingRef.current = true;
        try {
          const held = readQueueClaim();
          if (held && held.tab !== PANEL_TAB_ID && Date.now() - Number(held.at || 0) < CLAIM_TTL_MS) return;
          let storageUsable = true;
          try { window.localStorage.setItem(QUEUE_CLAIM_KEY, JSON.stringify({ tab: PANEL_TAB_ID, at: Date.now() })); } catch { storageUsable = false; }
          await new Promise((resolve) => setTimeout(resolve, 70));
          if (storageUsable) {
            const claim = readQueueClaim();
            if (!(claim && claim.tab === PANEL_TAB_ID)) return;
          }
          const turn = async () => {
            // 与服务端对账：上一轮（本页 / 别的标签页 / 飞书 / 刷新前）还在跑就不抢发。
            let running = true;
            try {
              const res = await fetch(`/dsh-ai-panel/models?cli=${encodeURIComponent(cli)}`);
              const data = await res.json();
              running = data.ok ? Boolean(data.running && data.running.running) : true;
            } catch { running = true; }
            if (STORES[cli].get().busy) return 'busy';
            if (running) {
              STORES[cli].set({ busy: true });
              setRestoredRunning(true);
              setModelNote('上一轮还在跑——结束后会接着发排队的消息');
              return 'waiting';
            }
            const pending = STORES[cli].get().queue || [];
            const next = pending[0];
            if (!next) return 'empty';
            store.set({ queue: pending.slice(1) });
            setModelNote('');
            await send(next);
            const lastMessage = (STORES[cli].get().messages || []).slice(-1)[0];
            if (/上一轮还在跑/.test(String(lastMessage?.error || ''))) {
              STORES[cli].set({ busy: true });
              setRestoredRunning(true);
              setModelNote('这一席正在别处运行——结束后会接着发排队的消息');
              return 'waiting';
            }
            return 'sent';
          };
          while (await turn() === 'sent') { /* 本轮结束，继续发下一条待发消息 */ }
        } finally {
          releaseQueueClaim();
          drainingRef.current = false;
        }
      };

      // 刷新后恢复 / 另一个标签页入队 / 本轮结束：只要确认空闲且有待发消息，自动续发。
      React.useEffect(() => {
        if (!modelsLoaded || busy || restoredRunning || drainingRef.current) return undefined;
        if (!(queue || []).length) return undefined;
        const timer = setTimeout(() => { void drainQueue().catch(() => {}); }, 150);
        return () => clearTimeout(timer);
      }, [modelsLoaded, busy, restoredRunning, queue]);

      /** Re-send the prompt of the turn that ends at `index`, after dropping it. */
      const retryTurn = (index) => {
        const current = STORES[cli].get();
        if (current.busy) { setModelNote('正在运行，先停下再重试'); return; }
        let userIndex = -1;
        for (let cursor = index; cursor >= 0; cursor -= 1) {
          if (current.messages[cursor]?.role === 'user') { userIndex = cursor; break; }
        }
        if (userIndex < 0) return;
        const prompt = current.messages[userIndex];
        store.patchThread((thread) => ({ ...thread, messages: thread.messages.slice(0, userIndex) }));
        setTimeout(() => { void send({ text: prompt.text, pictures: prompt.images || [] }); }, 30);
      };

      /** Copy this conversation up to `index` into a new thread (new CLI session). */
      const forkTurn = (index) => {
        const current = STORES[cli].get();
        const thread = newThreadFor(cli, null, `分叉 · ${String(current.title || '未命名').slice(0, 40)}`);
        thread.messages = current.messages.slice(0, index + 1).map((message) => ({ ...message, done: true }));
        thread.updatedAt = Date.now();
        store.addThread(thread);
        setModelNote('已分叉为新会话（CLI 侧从新会话开始，旧会话仍保留）');
      };

      const copyTurn = (index) => {
        const message = STORES[cli].get().messages[index];
        const issue = message?.replyIssue;
        const text = message?.text || (issue
          ? `${issue.title || '模型输出异常'}\n${issue.message || ''}\n${issue.hint || ''}`.trim()
          : '');
        try {
          navigator.clipboard.writeText(text).then(
            () => setModelNote('已复制'),
            () => setModelNote('复制失败'),
          );
        } catch {
          setModelNote('复制失败');
        }
      };

      /**
       * 压缩上下文（内部指令）：让当前这家把这段对话压成一份交接摘要，再开一条新会话
       * 只带着摘要继续 —— 旧会话留在历史里。走的是聊天同一条 /chat 路由且不传 sessionId，
       * 所以七家都能用；不改任何一家的配置，也不替它决定该留什么。
       */
      const compactThread = async () => {
        const current = STORES[cli].get();
        if (current.busy) { setModelNote('正在运行，先停下再压缩'); return; }
        const transcript = current.messages
          .filter((message) => message.text)
          .map((message) => `${message.role === 'user' ? '我' : label(cli)}：${message.text}`)
          .join('\n\n');
        if (!transcript.trim()) { setModelNote('还没有对话可以压缩'); return; }
        const prompt = '请把下面这段对话压缩成一份交接摘要，方便我开一条新会话接着干。'
          + '只输出摘要本身，不要寒暄，也不要改动任何文件。必须包含：目标、已经做了什么、当前状态、'
          + '关键决定与原因、还没做的事、涉及的文件路径。看不清的地方写「未确认」，不要编。控制在 800 字以内。\n\n'
          + transcript;
        setModelNote('正在压缩上下文…');
        try {
          const res = await fetch('/dsh-ai-panel/chat', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              cli,
              prompt,
              history: [],
              model: current.model.trim() || undefined,
              permission: current.permission || undefined,
              thinking: thinking || undefined,
            }),
          });
          if (!res.ok || !res.body) {
            const detail = await res.text().catch(() => '');
            throw new Error(`HTTP ${res.status} ${detail.slice(0, 200)}`);
          }
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let summary = '';
          let session = null;
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let index;
            while ((index = buffer.indexOf('\n\n')) >= 0) {
              const frame = buffer.slice(0, index).trim();
              buffer = buffer.slice(index + 2);
              if (!frame.startsWith('data:')) continue;
              let event;
              try { event = JSON.parse(frame.slice(5).trim()); } catch { continue; }
              if (event.kind === 'session' && event.id) session = event.id;
              else if (event.kind === 'text') summary = summary ? `${summary}\n\n${event.text}` : String(event.text || '');
              else if (event.kind === 'error') throw new Error(String(event.text || '它报错了'));
            }
          }
          if (!summary.trim()) throw new Error('它没有给出摘要');
          const thread = newThread(session, `压缩 · ${String(current.title || '未命名').slice(0, 40)}`);
          thread.messages = [
            { role: 'user', text: '（压缩上下文）把上面这段对话压成一份交接摘要。', tools: [] },
            { role: 'assistant', text: summary.trim(), tools: [], done: true },
          ];
          thread.updatedAt = Date.now();
          store.addThread(thread);
          setShowHistory(false);
          setModelNote('已压缩：旧对话留在历史里，这一条只带摘要继续');
        } catch (error) {
          setModelNote(`压缩失败：${String(error?.message || error)}`);
        }
      };

      /** Write a model name into the CLI's own config, as its new default. */
      const writeDefaultModel = async (value) => {
        const wanted = String(value || '').trim();
        if (!wanted) return;
        setModelNote('写入中…');
        try {
          const res = await fetch('/dsh-ai-panel/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ cli, model: wanted }),
          });
          const data = await res.json();
          if (!data.ok) throw new Error(data.error || '写入失败');
          setModels({ current: data.current ?? null, options: data.options ?? [], source: data.source ?? '' });
          store.set({ model: '' });
          setModelNote(`已设为 ${data.current || wanted} 的默认模型（原文件已备份，下一轮生效）`);
        } catch (error) {
          setModelNote(`写入失败：${String(error.message || error)}`);
        }
      };

      /**
       * Kimi 的思维档位不在命令行旗标里，只能写进它自己的 config.toml `[thinking] effort`：
       * 选完立刻 POST 给服务端落盘（写前备份，只改这一个键）；「跟随 CLI」还原改之前的值。
       * 这是全局设置，Kimi 的终端与后续对话一起生效。
       */
      const writeKimiThinking = async (value) => {
        setModelNote(value
          ? `正在把 Kimi 的思考强度设为「${thinkingLabel(value)}」…`
          : '正在把 Kimi 的思考设置交回它自己的配置…');
        try {
          const res = await fetch('/dsh-ai-panel/kimi-thinking', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ effort: value || '' }),
          });
          const data = await res.json();
          if (!data.ok) throw new Error(data.error || '写入失败');
          setModelNote(value
            ? `Kimi 思考强度已设为「${thinkingLabel(value)}」（全局生效，Kimi 终端同步）`
            : (data.effort ? `已跟随 Kimi 自己的配置（当前是「${thinkingLabel(data.effort)}」）` : '已跟随 Kimi 自己的配置（它没写死思考档位）'));
          return true;
        } catch (error) {
          setModelNote(`Kimi 思考设置保存失败：${String(error.message || error)}`);
          return false;
        }
      };

      const changeThinking = (value) => {
        const previous = thinking;
        store.set({ thinking: value });
        if (cli !== 'kimi') return;
        void writeKimiThinking(value).then((ok) => {
          if (!ok) store.set({ thinking: previous });
        });
      };

      /** Thinking depth: each CLI names the levels differently, so the list is per-CLI. */
      const thinkingOptions = cli === 'claude'        ? ['low', 'medium', 'high', 'xhigh', 'max']
        : cli === 'codex'
          ? ['minimal', 'low', 'medium', 'high']
          : cli === 'hermes'
            ? ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']
            : cli === 'opencode'
              // opencode calls it a "variant": provider-specific reasoning effort.
              ? ['minimal', 'low', 'medium', 'high', 'max']
              : cli === 'mcode'
                // mcode calls it `--effort`; a model that does not support it
                // answers with its own clear error instead of running.
                ? ['low', 'medium', 'high', 'xhigh', 'max']
                // Kimi 没有逐轮旗标；这些档位由面板写进它自己的 config.toml [thinking] effort（见 writeKimiThinking）。
                : cli === 'kimi' ? ['low', 'medium', 'high', 'xhigh', 'max']
                  : ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

      const saveModelAsDefault = () => writeDefaultModel(model);

      // Enter sends (the host's own composer does the same); Shift+Enter inserts
      // a line break so long prompts still work.
      const onKeyDown = (event) => {
        if (event.key !== 'Enter') return
        if (event.shiftKey) return
        if (event.isComposing || event.keyCode === 229) return
        event.preventDefault()
        send()
      };

      // Neutral accents from the host palette: all five panels should read like
      // one product; the agent's own icon carries its identity.
      const themeVars = {
        '--ap-tint': 'var(--dsw-text-secondary, #94a3b8)',
        '--ap-tint-soft': 'rgba(127,127,127,.12)',
        '--ap-tint-line': 'rgba(127,127,127,.26)',
      };
      /** 它能不能不问你直接动文件（Claude 会在对话里弹审批卡）。 */
      const permissionOptions = cli === 'claude'
        ? [
          { value: '', label: '默认：动文件前问我' },
          { value: 'acceptEdits', label: '允许它直接改文件' },
          { value: 'plan', label: '只出方案，不动文件' },
          { value: 'bypassPermissions', label: '全部放行' },
        ]
        : cli === 'hermes'
          ? [
            { value: '', label: '默认：危险命令会拦' },
            { value: 'full', label: '全部放行' },
          ]
          : cli === 'pi'
            ? [
              { value: '', label: '默认：直接改文件' },
              { value: 'trust', label: '信任本项目（少问）' },
            ]
            : cli === 'openclaw'
              ? [{ value: '', label: '默认：按它自己的审批策略' }]
              : cli === 'opencode'
                ? [
                  { value: '', label: '默认：动文件前问我' },
                  { value: 'full', label: '全部放行' },
                ]
                : cli === 'mcode'
                  ? [
                    { value: '', label: '默认：按它自己的策略（smart）' },
                    { value: 'full', label: '全部放行' },
                  ]
                  : cli === 'kimi'
                    ? [{ value: '', label: '默认：自动执行（遵循 Kimi 自己的权限配置）' }]
                    : [
            { value: '', label: '默认：只读，不改文件' },
            { value: 'full', label: '全部放行' },
          ];
      const historySection = { padding: '8px 16px 2px', fontSize: '11px', color: FAINT };
      const historyRow = {
        display: 'flex', gap: '8px', alignItems: 'baseline', padding: '5px 16px',
        cursor: 'pointer', fontSize: '12px', borderRadius: '6px',
      };
      const diskSessions = disk === 'loading' ? null : (disk?.sessions ?? []);

      // Bottom status line, mirroring the host UI: turns/steps, speed, tokens
      // with the cache share, and the cost of the last run.
      const lastRun = [...messages].reverse().find((message) => message.role === 'assistant' && message.usage);
      const statusBits = [];
      if (lastRun) {
        const usage = lastRun.usage;
        const assistantTurns = messages.filter((message) => message.role === 'assistant').length;
        const steps = lastRun.tools ? lastRun.tools.length : 0;
        statusBits.push(`${lastRun.turns ?? assistantTurns} 轮 · ${steps} 步`);
        const durationMs = usage.durationMs ?? (lastRun.startedAt && lastRun.endedAt ? lastRun.endedAt - lastRun.startedAt : null);
        if (durationMs && usage.output) statusBits.push(`${Math.round(usage.output / (durationMs / 1000))} tok/s`);
        const total = (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0) + (usage.output ?? 0);
        if (total) {
          const cachePct = total ? Math.round(((usage.cacheRead ?? 0) / total) * 100) : 0;
          statusBits.push(`${formatTokens(total)} tok · 缓存 ${cachePct}%`);
        }
        if (lastRun.cost) statusBits.push(formatUsd(lastRun.cost));
      }
      statusBits.push(models.current || 'CLI 默认');
      // A parked approval means the CLI is literally waiting for a click: say it
      // where the user is already looking (the composer), not only in the bubble.
      const pendingApproval = messages.reduce(
        (count, message) => count + (message.approvals || []).filter((item) => !item.decided).length,
        0,
      );
      if (pendingApproval) statusBits.push(`待审批 ${pendingApproval} 项`);

      // What the 「＋」 button offers: two things to add, then the internal commands
      // that act on this conversation itself (the host's menu lists the same kind).
      // Nothing here touches a CLI's own configuration.
      const plusItems = [
        { id: 'image', section: '添加', icon: 'image', label: '图片或视频', hint: '从电脑选文件；视频自动抽 3 帧', disabled: busy, run: pickFiles },
        { id: 'arts', section: '添加', icon: 'box', label: '产物清单', hint: '这次对话交回来的文件', run: () => setShowArts(true) },
        { id: 'compact', section: '指令', icon: 'compact', label: '压缩上下文', hint: '把这段对话压成一份摘要，开新会话接着干', disabled: busy || !messages.some((message) => message.text), run: () => { void compactThread(); } },
        { id: 'new', section: '指令', icon: 'new', label: '新建对话', hint: '开一条新的，当前这条留在历史里', run: () => { store.startThread(); setShowHistory(false); } },
        { id: 'stop', section: '指令', icon: 'stop', label: '停止这一轮', hint: '它正在跑的那一轮', disabled: !busy, run: stop },
        { id: 'history', section: '指令', icon: 'history', label: '历史会话', hint: '本面板记录的对话', run: openHistory },
        { id: 'export', section: '指令', icon: 'export', label: '导出为 Markdown', hint: '把当前对话存成 .md 文件', disabled: messages.length === 0, run: exportThread },
        { id: 'cost', section: '指令', icon: 'cost', label: '本会话成本', hint: '这条对话一共花了多少', disabled: messages.length === 0, run: () => pushNote('/cost', runCommand('/cost')) },
        { id: 'help', section: '指令', icon: 'help', label: '全部指令', hint: '在输入框里打 / 也能用', run: () => pushNote('/help', runCommand('/help')) },
      ];

      const statusLine = h('div', { className: 'ap-statusline' },
        statusBits.map((bit, index) => h('span', { key: index, className: 'ap-status-bit' }, bit)));

      return h(React.Fragment, null,
      h('style', { key: 'ap-style' }, PANEL_CSS),
      h('div', { className: 'ap-panel', lang: 'zh-Hans', 'data-cli': cli, style: { ...themeVars, '--ap-content': `${contentWidth}px` } },
      h('div', { className: 'ap-head' },
        h('img', {
          className: 'ap-icon',
          src: iconUrl(cli),
          alt: '',
          title: label(cli),
          draggable: false,
        }),
        h('span', { className: 'ap-title' }, label(cli)),
        busy ? h('span', { className: 'ap-work-spin', title: '这一轮正在跑', 'aria-label': '运行中' }) : null,
        h('span', { className: 'ap-status' }, busy ? '运行中' : (sessionId ? '会话已建立' : '新会话')),
        h('span', { className: 'ap-brandmark', title: '派塔台 · 一个界面接入 8 个 CLI agent' },
          h(PiTowerMark),
          h('span', { className: 'ap-brand' }, '派塔台')),
      h('span', { className: 'ap-ver', title: '面板版本（用于确认新代码已加载）' }, 'v93'),
        h('div', { className: 'ap-actions' },
          h('button', {
            className: `ap-chip${showHome ? ' is-on' : ''}`,
            onClick: () => setShowHome((value) => !value),
            title: '总览：各家各擅长什么、现在能不能用',
          }, '总览'),
          h('button', {
            className: `ap-chip${showHistory ? ' is-on' : ''}`,
            onClick: openHistory,
          }, showHistory ? '收起' : `历史 ${threads.length}`),
          h('button', {
            className: `ap-chip${showArts ? ' is-on' : ''}`,
            onClick: () => setShowArts((value) => !value),
            title: '产物：这次对话交回来的文件 + 工作目录里最近改过的文件',
          }, showArts ? '收起' : '产物'),
          h('button', {
            className: `ap-chip${showTerm ? ' is-on' : ''}`,
            onClick: () => setShowTerm((value) => !value),
            title: '原生终端：直接跑它自己的交互界面（功能与命令行完全一致）',
          }, showTerm ? '返回对话' : '终端'),
          h('button', {
            className: `ap-chip ap-chip-more${showMore ? ' is-on' : ''}`,
            onClick: () => setShowMore((value) => !value),
            'aria-haspopup': 'menu',
            'aria-expanded': showMore,
            'aria-label': '更多功能',
            title: '更多：飞书接入、导出、体检、高级设置',
          }, h(QuietIcon, { name: 'more', size: 16 })),
          h('button', {
            className: 'ap-chip is-primary',
            onClick: () => { store.startThread(); setShowHistory(false); setShowMore(false); },
          }, '新对话'),
          showMore ? h('div', { className: 'ap-menu', role: 'menu' },
            FEISHU_UI_SEATS.has(cli) ? h('button', {
              className: `ap-menu-item${showFeishu ? ' is-on' : ''}`,
              role: 'menuitem',
              onClick: () => { setShowFeishu((value) => !value); setShowMore(false); },
              title: '飞书接入：通过飞书远程和这个席位对话，与电脑端共用同一会话',
            }, '飞书') : null,
            messages.length > 0 ? h('button', {
              className: 'ap-menu-item',
              role: 'menuitem',
              onClick: () => { setShowMore(false); exportThread(); },
            }, '导出为 Markdown') : null,
            h('button', {
              className: `ap-menu-item${showHealth ? ' is-on' : ''}`,
              role: 'menuitem',
              onClick: () => { setShowMore(false); toggleHealth(); },
              title: '体检：8 个 agent 是否装好、现在谁在干活、谁上次失败了',
            }, h('span', { className: `ap-chip-dot${healthBadge}` }), '体检'),
            h('button', {
              className: `ap-menu-item${showRail ? ' is-on' : ''}`,
              role: 'menuitem',
              onClick: () => { setShowMore(false); toggleRail(); },
              title: '高级设置：会话列表、模型、权限、改动文件、成本',
            }, showRail ? '收起设置' : '高级设置')) : null)),

      showFeishu && FEISHU_UI_SEATS.has(cli) ? h(FeishuConfigDrawer, { cli, onClose: () => setShowFeishu(false) }) : null,
      showHistory ? h('div', { className: 'ap-drawer' },
      h('div', { style: historySection }, '本面板记录'),
      threads.map((thread) => h('div', {
        key: thread.key,
        onClick: () => { store.openThread(thread.key); setShowHistory(false); },
        style: {
          ...historyRow,
          background: thread.key === activeKey ? 'rgba(127,127,127,0.18)' : 'transparent',
        },
      },
      h('span', {
        style: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      }, threadTitle(thread)),
      (thread.origin === 'feishu' || String(thread.key).startsWith('im:')) ? h('span', {
        title: '这条会话与飞书绑定：飞书发来的消息和回复会同步显示在这里',
        style: { flex: '0 0 auto', fontSize: '11px', padding: '0 6px', borderRadius: '4px', background: 'rgba(127,127,127,.12)', color: 'var(--dsw-text-secondary,#94a3b8)', border: '1px solid var(--dsw-border,rgba(127,127,127,.26))' },
      }, '飞书') : null,
      h('span', { style: { color: FAINT, fontSize: '11px', whiteSpace: 'nowrap' } },
        `${thread.messages.length} 条 · ${timeAgo(thread.updatedAt)}`),
      h('span', {
        title: '删除这个会话',
        onClick: (event) => { event.stopPropagation(); store.removeThread(thread.key); },
        style: { color: FAINT, cursor: 'pointer', fontSize: '13px', padding: '0 4px', lineHeight: '14px' },
      }, h(QuietIcon, { name: 'x', size: 12 })))),

      cli === 'claude' ? h('div', null,
        h('div', { style: historySection }, 'Claude CLI 磁盘历史'),
        disk === 'loading'
          ? h('div', { style: { ...historySection, paddingTop: 0 } }, '读取中…')
          : diskSessions.length === 0
            ? h('div', { style: { ...historySection, paddingTop: 0 } }, disk?.note || '这个目录下没有历史会话')
            : diskSessions.map((entry) => h('div', {
              key: entry.id,
              onClick: () => openDiskSession(entry),
              style: historyRow,
            },
            h('span', {
              style: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
            }, entry.title),
            h('span', { style: { color: FAINT, fontSize: '11px', whiteSpace: 'nowrap' } },
              `${Math.round(entry.bytes / 1024)} KB · ${timeAgo(entry.updatedAt)}`))))
        : h('div', { style: { ...historySection, paddingTop: 0 } },
          cli === 'mcode'
            ? 'MiniMax Code 的会话由它自己管理（面板不读它的数据目录），这里只显示本面板记录的会话。'
            : cli === 'kimi'
              ? 'Kimi Code 的会话由它自己管理（面板不读它的数据目录），这里只显示本面板记录的会话。'
            : 'Codex 不把可列出的历史放在磁盘上，这里只显示本面板记录的会话。'),

      historyError ? h('div', { style: { ...historySection, color: 'var(--ap-err,#f87171)' } }, historyError) : null
      ) : null,

      h('div', { className: 'ap-main' },
      showHome ? h('div', { className: 'ap-home' },
        h('div', { className: 'ap-home-head' },
          h('div', { className: 'ap-home-headtext' },
            h('div', { className: 'ap-home-title' }, '派塔台 · 一个界面调用八家 AI 编程助手'),
            h('div', { className: 'ap-home-sub' },
              '挑一个顺手的，把任务用一句话交给它；不确定先用 Claude Code。')),
          h('button', { className: 'ap-chip ap-home-go', onClick: closeHome }, `直接进入 ${label(cli)}`)),
        homeHint ? h('div', { className: 'ap-home-hint' }, homeHint) : null,
        (health?.agents || []).length
          ? h('div', { className: 'ap-home-grid' },
            health.agents.map((agent) => {
              const ready = agent.exists && agent.state === 'ok';
              const stateText = agent.bot?.state === 'working' ? '在干活'
                : !agent.exists ? '没装'
                  : agent.state === 'ok' ? '可用' : '要配一下';
              return h('button', {
                key: agent.cli,
                className: `ap-home-card${agent.cli === cli ? ' is-self' : ''}${ready ? '' : ' is-off'}`,
                onClick: () => goAgent(agent.cli),
                title: ready ? '点一下进入它的对话' : '现在还不能用，点进去看缺什么',
              },
              h('div', { className: 'ap-home-card-top' },
                h('img', {
                  className: 'ap-home-icon',
                  src: iconUrl(agent.cli),
                  alt: '',
                  draggable: false,
                }),
                h('span', { className: 'ap-home-name' }, agent.label || label(agent.cli)),
                h('span', { className: `ap-health-dot is-${agent.bot?.state === 'working' ? 'work' : ready ? 'ok' : 'bad'}` }),
                h('span', { className: 'ap-home-state' }, stateText)),
              h('div', { className: 'ap-home-good' }, BRIEF[agent.cli]?.good || ''),
              ready ? null : h('div', { className: 'ap-home-bad' },
                agent.hint || '点右上角「体检」看缺什么'));
            }))
          : h('div', { className: 'ap-home-sub' }, '正在读取各家的状态…'))
        : null,
      h('div', { className: 'ap-left', style: showHome ? { display: 'none' } : undefined },
      models.stale
        ? h('div', {
          className: 'ap-notice',
          style: { margin: '0 18px', padding: '7px 10px', borderRadius: 8, border: '1px solid rgba(248,113,113,.4)', background: 'rgba(248,113,113,.1)', color: 'var(--ap-err,#fca5a5)', fontSize: 12 },
        }, `面板的服务端还是旧版，不认识 ${label(cli)}（模型、图标都被当成了别家）——重启 DSH，或在插件页把派塔台关一次再开。`)
        : null,

      showArts ? h('div', { className: 'ap-drawer' }, h(ArtifactDrawer, { cli, messages })) : null,

      h('div', { className: `ap-body-wrap${showTerm ? ' is-term' : ''}` },
      h('div', {
        className: `ap-grip${dragging ? ' is-drag' : ''}`,
        'data-side': 'left',
        title: '拖动调整对话宽度（会记住）',
        onPointerDown: (event) => startResize(event, 'left'),
      }),
      h('div', {
        className: `ap-grip${dragging ? ' is-drag' : ''}`,
        'data-side': 'right',
        title: '拖动调整对话宽度（会记住）',
        onPointerDown: (event) => startResize(event, 'right'),
      }),
      // 右侧「提问刻度」：一列横杠 = 你的每一次提问（悬停看那句开头，点一下跳过去）。
      userTurns.length > 1
        ? h('div', {
          className: 'ap-mmap',
          title: `这一段对话里你有 ${userTurns.length} 次提问 · 点横杠跳过去`,
        },
        userTurns.map((item, k) => h('button', {
          key: item.index,
          className: `ap-mtick${k === tickAt ? ' is-on' : ''}`,
          title: String(item.message.text || '（这一条没有文字）').slice(0, 60),
          'aria-label': `第 ${k + 1} 次提问`,
          onClick: () => jumpToUser(k),
        })))
        : null,
      showHealth
        ? h('div', { className: 'ap-health' },
          health?.error
            ? h('div', { className: 'ap-health-line is-bad' }, `状态读不到：${health.error}`)
            : (health?.agents || []).length
              ? (health.agents).map((agent) => h('div', {
                key: agent.cli,
                className: `ap-health-row${agent.cli === cli ? ' is-self' : ''}`,
              },
              h('span', { className: `ap-health-dot is-${agent.bot?.state === 'working' ? 'work' : agent.bot?.state === 'error' ? 'bad' : agent.state === 'ok' ? 'ok' : agent.state === 'missing' ? 'bad' : 'warn'}` }),
              h('span', { className: 'ap-health-name' }, agent.label),
              h('span', { className: 'ap-health-ver' }, agent.version || (agent.exists ? '已安装' : '未安装')),
              updateFor(updates, agent.cli)
                ? h(UpgradeMark, { info: updateFor(updates, agent.cli), size: 13 })
                : null,
              h('span', { className: 'ap-health-bot' }, (() => {
                const bot = agent.bot || {};
                if (bot.state === 'working') return '在干活';
                if (!agent.exists) return '离线';
                const when = bot.lastAt ? `${Math.max(1, Math.round((Date.now() - bot.lastAt) / 60000))} 分钟前` : '还没聊过';
                return `${when} · 今日 ${bot.turnsToday || 0} 轮${bot.lastMs ? ` · 上轮 ${(bot.lastMs / 1000).toFixed(1)}s` : ''}`;
              })()),
              // 它自己的记忆从哪来 —— 面板不新建记忆，只把已有的说清楚
              agent.memory?.length
                ? h('span', { className: 'ap-health-mem', title: '这个 agent 自带的记忆' }, `记忆：${agent.memory.join(' · ')}`)
                : null,
              agent.hint
                ? h('span', { className: 'ap-health-hint' }, agent.hint)
                : agent.bot?.lastError
                  ? h('span', { className: 'ap-health-hint is-bad' }, `上次失败：${agent.bot.lastError}`)
                  : null))
              : h('div', { className: 'ap-health-line' }, '正在读取状态…'),
          // L2：让 bot 自己干活 —— 定时跑一轮，结果进收件箱
          h('div', { className: 'ap-bots' },
            h('div', { className: 'ap-bots-head' },
              h('span', null, '自动任务'),
              h('button', {
                type: 'button',
                className: 'ap-chip',
                onClick: () => postBots({
                  cli,
                  prompt: '自检：用三句话报告你所在项目当前的状态、刚做完什么、下一步该做什么。',
                  everyMinutes: 60,
                }).then(loadBots),
                title: '让这个 agent 每小时自己汇报一次',
              }, '＋ 每小时自报')),
            (bots.jobs || []).length === 0
              ? h('div', { className: 'ap-health-line' }, '还没有自动任务。')
              : (bots.jobs || []).map((job) => h('div', { key: job.id, className: 'ap-bot-row' },
                h('span', { className: 'ap-health-name' }, label(job.cli)),
                h('span', { className: 'ap-health-bot' }, `每 ${job.everyMinutes} 分钟 · ${job.lastRunAt ? `${Math.max(1, Math.round((Date.now() - job.lastRunAt) / 60000))} 分钟前跑过` : '还没跑过'}`),
                h('span', { className: 'ap-bot-actions' },
                  h('button', { type: 'button', className: 'ap-link', onClick: () => postBots({ action: 'run', id: job.id }).then(loadBots) }, '立即跑'),
                  h('button', {
                    type: 'button',
                    className: 'ap-link',
                    title: '切换间隔：30 → 60 → 120 → 240 分钟',
                    onClick: () => {
                      const next = ({ 30: 60, 60: 120, 120: 240, 240: 30 })[job.everyMinutes] || 60;
                      postBots({
                        cli: job.cli, prompt: job.prompt, everyMinutes: next, watchPath: job.watchPath || '',
                      }).then(loadBots);
                    },
                  }, job.watchPath ? '监听' : `${job.everyMinutes}m`),
                  h('button', { type: 'button', className: 'ap-link', onClick: () => postBots({ action: 'remove', id: job.id }).then(loadBots) }, '删掉')))),
            h('button', {
              type: 'button',
              className: 'ap-chip',
              title: `监听 ${label(cli)} 的工作目录，一有改动就让它自己看一遍`,
              onClick: () => postBots({
                cli,
                prompt: '工作目录刚刚有改动：用三句话说明改了什么、有没有风险、下一步建议。',
                everyMinutes: 15,
                watchPath: health?.agents?.find((agent) => agent.cli === cli)?.cwd || '',
              }).then(loadBots),
            }, '＋ 监听目录变化'),
            // L3：角色与记忆 —— 会注入到每次请求的提示词前面
            h('div', { className: 'ap-persona' },
              h('div', { className: 'ap-bots-head' }, h('span', null, `${label(cli)} 的角色与记忆`)),
              h('textarea', {
                className: 'ap-persona-text',
                placeholder: '角色设定（例如：你是严谨的后端工程师，回答先给结论再给依据，中文）',
                value: selfPersona.text || '',
                rows: 2,
                onChange: (event) => {
                  const text = event.target.value;
                  setPersonas((prev) => ({ ...prev, [cli]: { ...(prev[cli] || {}), text } }));
                },
                onBlur: () => savePersona({ text: selfPersona.text || '' }),
              }),
              h('textarea', {
                className: 'ap-persona-text',
                placeholder: '长期记忆（一行一条，会自动累积并注入）',
                value: selfPersona.memory || '',
                rows: 2,
                onChange: (event) => {
                  const memory = event.target.value;
                  setPersonas((prev) => ({ ...prev, [cli]: { ...(prev[cli] || {}), memory } }));
                },
                onBlur: () => savePersona({ memory: selfPersona.memory || '' }),
              })),
            (bots.inbox || []).length
              ? h('div', { className: 'ap-bot-inbox' },
                h('div', { className: 'ap-bots-head' }, h('span', null, '主动汇报（最新）')),
                h('div', { className: 'ap-health-line' }, (() => {
                  const item = bots.inbox[0];
                  const when = `${Math.max(1, Math.round((Date.now() - item.at) / 60000))} 分钟前`;
                  const body = String(item.text || '').slice(0, 300);
                  return `${label(item.cli)} · ${when}${item.error ? ` · 失败：${item.error}` : ''} —— ${body}`;
                })()))
              : null))
        : null,
      showTerm ? h(PtyTerminal, {
        key: `term-${cli}-${activeKey}`,
        cli,
        session: sessionId || '',
        onSession: (id) => {
          if (cli !== 'codex' || !id) return;
          store.patchThread((thread) => (thread.sessionId ? thread : { ...thread, sessionId: id, updatedAt: Date.now() }));
        },
      }) : null,
      h('div', { className: 'ap-body', ref: scrollRef, onScroll: onBodyScroll, style: showTerm ? { display: 'none' } : undefined },
      messages.length === 0
        ? h('div', { className: 'ap-empty' },
          h('div', { className: 'ap-empty-title' }, `${label(cli)} 已就绪`),
          h('div', { className: 'ap-empty-good' }, BRIEF[cli]?.good || '把任务用一句话交给它就行'),
          h('div', { className: 'ap-ex-list' },
            (BRIEF[cli]?.examples || []).map((text, index) => h('button', {
              key: index,
              className: 'ap-ex',
              title: '点一下填进输入框，改完再发',
              onClick: () => { store.set({ input: text }); inputRef.current?.focus(); },
            }, text))),
          h('div', { className: 'ap-empty-tip' },
            'Enter 发送 · Shift+Enter 换行 · 输入 /help 看面板命令'))
        : messages.map((message, index) => {
          // OpenUI 卡片（2026-12-16 试点）：回答定稿后若含 OpenUI Lang，就画成卡片，正文里不再重复源码。
          const openuiBlocks = message.role === 'assistant' && message.done ? collectOpenUILang(message.text) : [];
          const viewText = openuiBlocks.length ? stripOpenUILang(message.text) : message.text;
          // 本轮产物（服务端发来的 artifacts 事件）里，已经在正文里提到过的（会由 ArtifactList 画）不重复画。
          const turnArtifacts = message.role === 'assistant' && Array.isArray(message.artifacts)
            ? message.artifacts.filter((item) => item && typeof item.path === 'string' && item.path && !isNoiseTurnArtifact(item.path) && !collectArtifactPaths(viewText).includes(item.path))
            : [];
          // 有产物（本轮产物或正文里提到的文件）的一轮：让消息列撑满，产物卡片才不会被短回答挤成一小条。
          const hasArtifacts = turnArtifacts.length > 0 || (message.role === 'assistant' && Boolean(message.text) && collectArtifactPaths(message.text).length > 0);
          return h('div', {
          key: index,
          className: `ap-turn${message.role === 'user' ? ' is-user' : ''}${openuiBlocks.length ? ' has-openui' : ''}${hasArtifacts ? ' has-artifacts' : ''}`,
          'data-user': message.role === 'user' ? '1' : '0',
        },
        h('div', { className: 'ap-col' },
        String(activeKey || '').startsWith('im:') ? h('div', {
          style: {
            fontSize: '10.5px', marginBottom: 2, lineHeight: 1.4,
            color: message.origin === 'feishu' ? 'var(--ap-accent)' : 'var(--dsw-text-muted,#64748b)',
          },
          title: message.origin === 'feishu' ? '这一条来自飞书（回复也发回了飞书，并在电脑端留档）' : '这一条是在电脑端直接发送或由电脑端回合产生的，不会发到飞书',
        }, message.origin === 'feishu' ? '飞书' : '电脑端') : null,
        h('div', {
          className: `ap-bubble ${message.role === 'user' ? 'is-user' : 'is-assistant'}`,
        },
        // Process first, answer last: tools / thinking / edits fold into one row so a
        // long run never buries the result the user actually asked for.
        message.role === 'user'
          ? null
          : h('div', null,
            (message.approvals || []).map((item) => h(ApprovalCard, {
              key: item.id, item, onDecide: decideApproval,
            })),
            h(ThinkBlock, {
              text: message.thinking || '',
              live: index === messages.length - 1 && !message.done && busy,
            }),
            h(ActivityBlock, {
              message,
              live: index === messages.length - 1 && !message.done && busy,
            })),
        message.replyIssue ? h(ReplyGuardBlock, { issue: message.replyIssue }) : null,
        message.error ? h(ErrBlock, { raw: message.error }) : null,
        message.notices?.length
          ? h('div', { className: 'ap-notice' }, message.notices.join(' · '))
          : null,
        message.proactive
          ? h('div', { className: 'ap-proactive', title: '这一条是它按自动任务自己跑出来的，不是你问的' }, '主动汇报')
          : null,
        message.role === 'user'
          ? h('div', null,
            message.images?.length
              ? h('div', { className: 'ap-attachments', style: { marginBottom: 6 } },
                message.images.map((src, pictureIndex) => h('img', {
                  key: pictureIndex, src, className: 'ap-att-img', alt: '附件',
                })))
              : null,
            message.text)
          : viewText
            // The message still streaming is re-parsed every chunk anyway; finished
            // ones come from cache so they keep their DOM and stop reflowing.
            ? h('div', { className: 'ap-md' },
              index === messages.length - 1 && !message.done
                ? renderMarkdown(viewText)
                : renderMarkdownCached(viewText))
            : (openuiBlocks.length ? null : (message.done || busy ? '' : h('span', { style: { opacity: 0.6 } }, '…')))),
        // Deliverables: whatever files the answer points at become cards.
        message.role === 'assistant' && message.text
          ? h(ArtifactList, { text: message.text })
          : null,
        // 本轮产物：这一轮在 agent 工作目录里新写/改过的文件 → 可直接点开的交付物卡片。
        turnArtifacts.length ? h(TurnArtifacts, { items: turnArtifacts }) : null,
        // OpenUI Lang → 官方渲染器画成可交互卡片（定稿后才画，流式期间仍显示原文）。
        openuiBlocks.map((lang, blockIndex) => h(OpenUIBlock, {
          key: `openui-${blockIndex}`,
          lang,
          // 卡片按钮回传的话带 `/openui ` 前缀填进输入框：回车后仍走卡片模式（命令被面板接住，不会发给 CLI 字面量）。
          onAsk: (text) => { store.set({ input: `/openui ${text}` }); try { inputRef.current && inputRef.current.focus(); } catch (e) { /* focus is best effort */ } },
        })),
        // 每轮成本不再单独贴一行：底部状态栏已统一显示最近一轮的金额，一处即可。
        message.role === 'assistant' && message.done
          ? h('div', { className: 'ap-turn-actions' },
            h('button', {
              className: 'ap-link',
              onClick: () => retryTurn(index),
              title: '重试：删掉这一轮的回答，重发上一句',
              'aria-label': '重试',
            }, turnActionIcon('retry')),
            h('button', {
              className: 'ap-link',
              onClick: () => forkTurn(index),
              title: '分叉：从这里开一条新会话',
              'aria-label': '分叉',
            }, turnActionIcon('fork')),
            h('button', {
              className: 'ap-link',
              onClick: () => copyTurn(index),
              title: '复制这条回答',
              'aria-label': '复制',
            }, turnActionIcon('copy')))
          : null))})),

      showJump
        ? h('button', { className: 'ap-jump', onClick: jumpToBottom }, h(QuietIcon, { name: 'arrowDown', size: 14 }), '有新的内容')
        : null),

            h('div', { className: 'ap-compose', style: showTerm ? { display: 'none' } : undefined },
      // Queued messages sit right above the input, numbered, each with ↑ (move
      // to the head) and × (drop) — the user asked to see what is waiting.
      queue.length
        ? h('div', { className: 'ap-queue' },
          queue.map((item, index) => h('div', { key: item.id || index, className: 'ap-queue-item' },
            h('span', { className: 'ap-queue-num' }, `${index + 1}`),
            h('span', { className: 'ap-queue-text', title: item.text }, item.text),
            h('button', {
              className: 'ap-queue-btn',
              title: '提到队首：这一轮结束立刻发',
              onClick: () => promoteQueued(item),
            }, h(QuietIcon, { name: 'arrowUp', size: 12 })),
            h('button', {
              className: 'ap-queue-btn',
              title: '取消这条排队',
              onClick: () => dropQueued(item.id),
            }, h(QuietIcon, { name: 'x', size: 12 })))))
        : null,
      attachments.length
        ? h('div', { className: 'ap-attachments' },
          attachments.map((item) => h('div', { key: item.id, className: 'ap-att' },
            h('img', { src: item.dataUrl, alt: item.name, title: item.name }),
            h('button', {
              className: 'ap-att-x',
              title: '移除',
              onClick: () => setAttachments((list) => list.filter((entry) => entry.id !== item.id)),
            }, h(QuietIcon, { name: 'x', size: 10 })))))
        : null,
      h(DraftBox, {
        store,
        inputRef,
        onKeyDown,
        placeholder: pendingApproval
          ? `有 ${pendingApproval} 个审批等你点「允许 / 拒绝」`
          : busy ? '正在运行…（Enter 把消息插进这一轮，点右下角停止）' : `给 ${label(cli)} 派任务，Enter 发送，Shift+Enter 换行`,
      }),
      h('input', {
        ref: fileRef,
        type: 'file',
        accept: 'image/*,video/*',
        multiple: true,
        style: { display: 'none' },
        onChange: onFiles,
      }),
      // Toolbar inside the card, the way the host's composer does it: quiet
      // controls on the left, the send action alone on the right.
      h('div', { className: 'ap-toolbar' },
        h('button', {
          ref: plusRef,
          className: `ap-tool${plusOpen ? ' is-on' : ''}`,
          onClick: togglePlus,
          'aria-haspopup': 'menu',
          'aria-expanded': plusOpen,
          title: '添加图片或视频，或挑一条常用指令',
        }, h(QuietIcon, { name: 'plus', size: 16 })),
        plusOpen && plusAnchor
          ? h(PlusMenu, {
            items: plusItems,
            anchor: plusAnchor,
            anchorEl: plusRef.current,
            onClose: () => setPlusOpen(false),
          })
          : null,
        models.stale
          ? h('select', {
            className: 'ap-model',
            disabled: true,
            title: '面板的服务端还是旧版，不认识这一家（把它的模型请求当成了别家）——重启 DSH，或在插件页把派塔台关一次再开',
          }, h('option', { value: '' }, '重启 DSH 后才有这一家的模型'))
          : (customModel || (model && !modelChoices(models).includes(model) && model !== models.current))
            ? h('input', {
              className: 'ap-model ap-model-input',
              value: model,
              autoFocus: true,
              placeholder: modelDefaultLabel(models),
              onChange: (event) => store.set({ model: event.target.value }),
              title: '只对下一轮生效；清空并确认就回到配置里的模型',
            })
            : h('select', {
              className: 'ap-model',
              value: model,
              onChange: (event) => {
                if (event.target.value === '__custom') { setCustomModel(true); return; }
                setCustomModel(false);
                store.set({ model: event.target.value });
              },
              title: models.source || '配置里的模型',
            },
            h('option', { value: '' }, modelDefaultLabel(models)),
            modelChoices(models).map((option) => h('option', { key: option, value: option },
              modelHint(option) ? `${option}（${modelHint(option)}）` : option)),
            h('option', { value: '__custom' }, '自定义…')),
        // 模型下拉后面紧跟思维模式：按钮显示当前档位，点开才出现强度滑杆（参考 OpenClaw WebUI 的 effort slider）。
        h(ThinkPicker, {
          thinking,
          options: thinkingOptions,
          onChange: changeThinking,
        }),
        h('select', {
          className: 'ap-perm',
          value: permission,
          onChange: (event) => store.set({ permission: event.target.value }),
          title: '它能不能不问你直接动文件',
        },
        permissionOptions.map((option) => h('option', { key: option.value, value: option.value }, option.label))),
        customModel
          ? h('button', {
            className: 'ap-chip',
            onClick: () => { setCustomModel(false); store.set({ model: '' }); },
            title: '回到配置里的模型',
          }, '用默认')
          : null,
        // Only claude / codex keep a "default model" line the panel may write.
        // The other four keep it in their own files, which the panel refuses to
        // touch, so the button stays disabled and points at the skill instead.
        cli === 'claude' || cli === 'codex'
          ? h('button', {
            className: 'ap-chip',
            disabled: !model.trim(),
            onClick: saveModelAsDefault,
            title: '把这里填的模型写进该 CLI 自己的配置文件，成为它以后的默认模型（会先备份原文件）',
          }, '设为默认')
          : h('button', {
            className: 'ap-chip',
            disabled: true,
            title: '这一家的默认模型由它自己的命令改（面板不改它的配置文件）—— 让 DSH 按 pi-tower 技能帮你改',
          }, '设为默认'),
        h('span', { className: 'ap-note' },
          modelNote || (sessionId ? '可继续追问' : '新会话')),
        // Clicking must send the draft, so the handler takes no event argument:
        // send(override) would read `override.text` from the click event and send nothing.
        h(SendButton, {
          store,
          busy,
          hasAttachments: attachments.length > 0,
          onSend: () => { void send(); },
          onStop: () => stop(),
        }))),

      statusLine),

      showRail && !showHome ? h('aside', { className: 'ap-rail' },
      h('div', { className: 'ap-rail-title' }, '会话'),
      h('div', { className: 'ap-threads' },
        threads.map((thread) => h('button', {
          key: thread.key,
          className: `ap-thread${thread.key === activeKey ? ' is-on' : ''}`,
          title: thread.title || '未命名',
          onClick: () => store.openThread(thread.key),
        },
        h('span', { className: 'ap-thread-bar' }),
        h('span', { className: 'ap-thread-title' }, thread.title || '未命名')))),
      h('div', { className: 'ap-rail-row' }, h('span', { className: 'ap-rail-key' }, '模型'),
        h('span', { className: 'ap-rail-val', title: models.current || '' },
          (models.current || 'CLI 默认') + (modelHint(models.current) ? ` · ${modelHint(models.current)}` : ''))),
      h('div', { className: 'ap-rail-row' }, h('span', { className: 'ap-rail-key' }, '权限'),
        h('span', { className: 'ap-rail-val' },
          (permissionOptions.find((option) => option.value === (permission || '')) || permissionOptions[0]).label)),
      h('div', { className: 'ap-rail-row' }, h('span', { className: 'ap-rail-key' }, '会话 id'),
        h('span', { className: 'ap-rail-val', title: sessionId || '' }, sessionId || '未建立')),
      h('div', { className: 'ap-rail-row' }, h('span', { className: 'ap-rail-key' }, '本轮成本'),
        h('span', { className: 'ap-rail-val' }, formatUsd(totalCost(messages)))),
      h('div', { className: 'ap-rail-title', style: { marginTop: 4 } },
        `改动文件 ${messages.reduce((sum, message) => sum + (message.diffs?.length ?? 0), 0)}`),
      (() => {
        const files = [...new Set(messages.flatMap((message) => (message.diffs || []).map((diff) => diff.path)).filter(Boolean))];
        return files.length
          ? files.slice(-14).map((file) => h('div', { key: file, className: 'ap-rail-file', title: file }, file))
          : h('div', { className: 'ap-rail-file', style: { color: FAINT } }, '这一轮还没有改文件');
      })(),
      h('div', { className: 'ap-rail-title', style: { marginTop: 4 } }, '提示'),
      h('div', { className: 'ap-rail-file', style: { whiteSpace: 'normal', lineHeight: 1.7, color: FAINT } },
        'Enter 发送 · Shift+Enter 换行 · 工具调用折在气泡顶部')) : null)));
    }

    /**
     * Shared "who is working" poller for the sidebar icons. The panel's own store
     * only knows about turns started from this browser tab, and it stops being
     * rendered the moment another panel takes the main slot — which is exactly
     * when the user wants to know that an agent is still busy. So the truth comes
     * from the host (`/health`), polled once for all six icons.
     */
    const BUSY_HUB = (() => {
      const listeners = new Set()
      let snapshot = {}
      let timer = null
      let inFlight = false
      const tick = async () => {
        if (inFlight) return
        inFlight = true
        try {
          const response = await fetch('/dsh-ai-panel/health')
          const data = await response.json()
          const next = {}
          for (const agent of data.agents ?? []) next[agent.cli] = agent.bot?.state === 'working'
          const changed = JSON.stringify(next) !== JSON.stringify(snapshot)
          snapshot = next
          if (changed) for (const notify of listeners) notify()
        } catch {
          /* host asleep: keep the last snapshot */
        } finally {
          inFlight = false
        }
      }
      return {
        get: () => snapshot,
        // 本地一轮刚结束时立刻刷新一次，不必等下一个 5 秒轮询。
        tick: () => tick(),
        subscribe: (notify) => {
          listeners.add(notify)
          if (!timer) {
            void tick()
            timer = setInterval(tick, 2000)
          }
          return () => {
            listeners.delete(notify)
            if (!listeners.size) {
              clearInterval(timer)
              timer = null
            }
          }
        },
      }
    })()

    /**
     * 七席升级提示（只读）：/dsh-ai-panel/updates 的结果全页面共用一份。
     * 只展示「有新版」这一个信号，不自动升级、不执行任何命令；用户自己决定何时升。
     */
    const UPDATE_HUB = (() => {
      const EMPTY = { loading: true, ok: false, agents: {}, updatable: [], checkedAt: null, error: '' }
      const listeners = new Set()
      let snapshot = EMPTY
      let timer = null
      let inFlight = false
      let onVisible = null
      // ★ 2026-12-28：版本检查降频——启动（首次订阅）查一次，之后每 2 小时最多一轮；
      //   后台标签页不查，切回前台时若已超过 2 小时才补查。服务端同样缓存 2 小时。
      const UPDATE_POLL_MS = 2 * 60 * 60 * 1000
      let lastCheckedAt = 0
      const tick = async () => {
        if (inFlight) return
        if (typeof document !== 'undefined' && document.hidden) return
        if (lastCheckedAt && Date.now() - lastCheckedAt < UPDATE_POLL_MS) return
        inFlight = true
        try {
          const response = await fetch('/dsh-ai-panel/updates')
          const data = await response.json()
          lastCheckedAt = Date.now()
          const next = {
            loading: false,
            ok: Boolean(data.ok),
            agents: data.agents || {},
            updatable: data.updatable || [],
            checkedAt: data.checkedAt || null,
            error: data.error || '',
          }
          if (JSON.stringify(next) !== JSON.stringify(snapshot)) {
            snapshot = next
            for (const notify of listeners) notify()
          }
        } catch (error) {
          const next = { ...snapshot, loading: false, error: String((error && error.message) || error) }
          if (next.error !== snapshot.error || snapshot.loading) {
            snapshot = next
            for (const notify of listeners) notify()
          }
        } finally {
          inFlight = false
        }
      }
      return {
        get: () => snapshot,
        tick,
        subscribe: (notify) => {
          listeners.add(notify)
          if (!timer) {
            void tick()
            timer = setInterval(() => { void tick() }, UPDATE_POLL_MS)
            if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
              onVisible = () => { if (!document.hidden) void tick() }
              document.addEventListener('visibilitychange', onVisible)
            }
          }
          return () => {
            listeners.delete(notify)
            if (!listeners.size) {
              clearInterval(timer)
              timer = null
              if (onVisible && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
                document.removeEventListener('visibilitychange', onVisible)
              }
              onVisible = null
            }
          }
        },
      }
    })()

    function updateFor(updates, cli) {
      const info = updates && updates.agents && updates.agents[cli]
      return info && info.available === true ? info : null
    }

    function updateTitle(info) {
      const installed = info.installedRaw || info.installed || '未知版本'
      let latest = info.latest || info.latestVersion || '上游有新提交'
      if (info.cli === 'hermes' && info.main && info.main.shortSha) {
        const day = info.main.date ? ` · ${String(info.main.date).slice(0, 10)}` : ''
        latest += `（上游 main ${info.main.shortSha}${day}）`
      }
      return `${info.label || '这个坐席'} 有新版本可升级：已装 ${installed}，最新 ${latest}`
    }

    /** 小小的向上箭头：绿色圆底，深浅主题都看得见；只有升级提示用它。 */
    function UpgradeMark({ info, size = 14 }) {
      return h('span', {
        className: 'ap-upgrade-mark',
        title: updateTitle(info),
        'aria-hidden': 'true',
        style: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          flex: '0 0 auto', width: size + 2, height: size + 2, borderRadius: '50%',
          color: 'var(--ap-good,#4ade80)', background: 'rgba(74,222,128,.18)',
          boxShadow: 'inset 0 0 0 1px rgba(74,222,128,.5)',
          lineHeight: 0, pointerEvents: 'none',
        },
      }, h('svg', {
        viewBox: '0 0 16 16', width: size - 3, height: size - 3, 'aria-hidden': 'true',
        style: { display: 'block' },
      }, h('path', { d: 'M8 2.2 L13.2 7.4 H10.1 V12.2 H5.9 V7.4 H2.8 Z', fill: 'currentColor' })))
    }

    /**
     * 左侧栏每个坐席行尾的升级标志（sidebar.panellist.trailing，同 id）。
     * 宿主规定槽内是非交互内容：这里只画图标和隐藏说明文字，点它等于点整行（切到该坐席）。
     */
    function UpgradeTrailing({ cli, wide }) {
      const updates = React.useSyncExternalStore(UPDATE_HUB.subscribe, UPDATE_HUB.get, UPDATE_HUB.get)
      const info = updateFor(updates, cli)
      if (!info) return null
      return h('span', {
        className: 'ap-upgrade-trailing',
        // 宿主展开行最右侧是 28px 的「取消固定」图钉（绝对定位 right:0）。
        // 留出 28px 右外边距，把升级箭头挪到图钉左边并留约 7px 间隙；
        // 折叠窄栏（wide=false）仍由宿主贴在图标右上角，不挪。
        style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginLeft: wide ? 6 : 0, marginRight: wide ? 28 : 0 },
      },
      h(UpgradeMark, { info, size: wide ? 15 : 12 }),
      h('span', {
        style: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' },
      }, '有新版可升级'))
    }

    /**
     * 找「整行」的盒子：图标格被宿主裁没或换掉时，用离它最近的、有真实尺寸的祖先来锚定浮标。
     */
    function rowBoxOf(node) {
      let el = node
      for (let i = 0; i < 6 && el; i += 1) {
        const rect = el.getBoundingClientRect()
        if (rect.height >= 16 && rect.width >= 20) return { el, rect }
        el = el.parentElement
      }
      return null
    }

    /**
     * The sidebar row shows our icon and the host's own label, so activity has
     * to ride on the icon: a turning ring on the icon while that CLI is
     * mid-turn.
     *
     * ★ 宿主在「这一行被选中」时很可能换渲染路径/裁剪宽度 ⇒ 图标格可能整体不可见。
     *   所以这里每 500ms 实测一次图标格，**一旦看不见就把转环改画到 body 上**
     *   （`.ap-side-float`，fixed 定位、锚定整行右侧），顺带把实测结果报给
     *   `/term-geom`（stage=side-probe），下次出问题不必再靠猜。
     */
    /**
     * 塔台的「谁在飞」浮标：右下角一条胶囊，列出此刻还在跑的 agent 与已跑时长。
     * ★ 为什么另起一个：侧栏那一行是**宿主的**，我们只借了个图标格，而宿主在
     *   「该行被选中」时的渲染方式我们控制不了（v61/v62 两次都被它吃掉）。
     *   这个浮标画在 document.body 上，与宿主布局无关，点进任何面板都看得见。
     */
    const BUSY_HUD = (() => {
      let box = null
      let started = new Map()
      let timer = null
      let unsubscribe = null
      let watcher = null
      let lastSig = ''
      const report = (payload) => {
        fetch('/dsh-ai-panel/term-geom', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ stage: 'hud', ...payload }),
        }).catch(() => {})
      }
      const ensure = () => {
        if (box && box.isConnected) return box
        if (!document.body) return null
        box = document.createElement('div')
        box.className = 'ap-hud'
        document.body.appendChild(box)
        return box
      }
      /**
       * 宿主在某些视图下会重排/清空 body 的直接子节点（我们的浮标也会被顺手摘掉）。
       * 与其每次解释「怎么又没了」，不如自己看着：一旦发现自己不在文档里，就挂回去。
       */
      const watch = () => {
        if (watcher || !document.body || typeof MutationObserver !== 'function') return
        watcher = new MutationObserver(() => {
          if (box && !box.isConnected) {
            box = null
            report({ reason: 'reattach' })
            paint()
          }
        })
        watcher.observe(document.body, { childList: true })
      }
      const clock = (ms) => {
        const total = Math.max(0, Math.round(ms / 1000))
        return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
      }
      const paint = () => {
        const snapshot = BUSY_HUB.get()
        const now = Date.now()
        for (const cli of Object.keys(snapshot)) {
          if (snapshot[cli]) { if (!started.has(cli)) started.set(cli, now) } else started.delete(cli)
        }
        const busy = Object.keys(snapshot).filter((cli) => snapshot[cli])
        const el = ensure()
        if (!el) return
        watch()
        const sig = JSON.stringify([busy, busy.length ? 1 : 0])
        if (sig !== lastSig) {
          lastSig = sig
          report({ shown: busy.length > 0, chips: busy })
        }
        if (!busy.length) {
          el.replaceChildren()
          el.style.display = 'none'
          if (timer) { clearInterval(timer); timer = null }
          return
        }
        el.style.display = 'flex'
        const chips = busy.map((cli) => {
          const chip = document.createElement('div')
          chip.className = 'ap-hud-chip'
          const dot = document.createElement('span')
          dot.className = 'ap-hud-dot'
          const name = document.createElement('b')
          name.textContent = label(cli)
          const time = document.createElement('span')
          time.className = 'ap-hud-time'
          time.textContent = `正在工作 ${clock(now - (started.get(cli) || now))}`
          chip.append(dot, name, time)
          return chip
        })
        el.replaceChildren(...chips)
        if (!timer) timer = setInterval(paint, 1000)
      }
      return {
        start() {
          ensureGlobalCss()
          if (unsubscribe) return
          unsubscribe = BUSY_HUB.subscribe(paint)
          paint()
        },
        stop() {
          if (unsubscribe) { unsubscribe(); unsubscribe = null }
          if (watcher) { watcher.disconnect(); watcher = null }
          if (timer) { clearInterval(timer); timer = null }
          if (box) { box.remove(); box = null }
          started = new Map()
          lastSig = ''
        },
      }
    })()

    function SidebarIcon({ cli, ...rest }) {
      const store = STORES[cli]
      const state = useStoreFields(store, BUSY_FIELDS)
      // Host truth as well: a turn keeps running while the user is looking at
      // another panel (or another browser tab), and that is when it matters.
      const live = React.useSyncExternalStore(BUSY_HUB.subscribe, BUSY_HUB.get, BUSY_HUB.get)
      const busy = Boolean(state.busy) || Boolean(live[cli])
      const hostRef = React.useRef(null)
      const floatRef = React.useRef(null)
      // 诊断用：图标何时被挂载/卸载（宿主在选中该行时是否换了渲染路径）
      React.useEffect(() => {
        const post = (stage) => fetch('/dsh-ai-panel/term-geom', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ stage, cli }),
        }).catch(() => {})
        post('icon-mount')
        return () => post('icon-unmount')
      }, [cli])
      React.useEffect(() => {
        const dropFloat = () => {
          if (floatRef.current) {
            floatRef.current.remove()
            floatRef.current = null
          }
        }
        if (!busy) {
          dropFloat()
          return undefined
        }
        let lastSig = ''
        let stopped = false
        let lastGood = null
        const report = (payload) => {
          fetch('/dsh-ai-panel/term-geom', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ stage: 'side-probe', cli, ...payload }),
          }).catch(() => {})
        }
        const sample = () => {
          if (stopped) return
          const node = hostRef.current
          let info = { connected: false, why: 'no-ref' }
          if (node && !node.isConnected) info = { connected: false, why: 'detached' }
          else if (node) {
            const rect = node.getBoundingClientRect()
            const style = window.getComputedStyle(node)
            const parent = node.parentElement
            const parentStyle = parent ? window.getComputedStyle(parent) : null
            info = {
              connected: true,
              x: Math.round(rect.left),
              y: Math.round(rect.top),
              w: Math.round(rect.width),
              h: Math.round(rect.height),
              disp: style.display,
              vis: style.visibility,
              op: style.opacity,
              pOverflow: parentStyle ? parentStyle.overflow : '',
              pW: parent ? Math.round(parent.getBoundingClientRect().width) : 0,
              ringIn: Boolean(node.querySelector('.ap-side-ring')),
            }
          }
          const visible = Boolean(info.connected)
            && Number(info.w) >= 4 && Number(info.h) >= 4
            && info.disp !== 'none' && info.vis !== 'hidden' && Number(info.op || 1) > 0.05
          // 还有一种更阴的情况：图标格尺寸正常，但宿主把别的东西盖在它上面（高亮层/遮罩），
          // 于是我们的转环画了却看不见。用命中测试看它还在不在最上面几层。
          let occluded = false
          let onTop = ''
          if (visible && node && typeof document.elementsFromPoint === 'function') {
            const rect = node.getBoundingClientRect()
            const stack = document.elementsFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) || []
            const mine = (el) => el === node || node.contains(el)
            if (stack.length && !stack.slice(0, 3).some(mine)) {
              occluded = true
              const cover = stack[0]
              onTop = `${cover.tagName}${cover.className && typeof cover.className === 'string' ? `.${cover.className.split(' ')[0]}` : ''}`
            }
          }
          // 图标格看不见（或被盖住）时：先用「它最后一次看得见时的位置」，那是唯一可靠的锚点
          // （宿主若把整行内容换掉，我们的节点会被摘掉，量任何东西都量不到）。
          let anchor = null
          if (visible && !occluded && node) {
            const rect = node.getBoundingClientRect()
            lastGood = { right: rect.right, top: rect.top, height: rect.height }
            anchor = null
          } else {
            const box = rowBoxOf(node)
            anchor = box ? { right: box.rect.right, top: box.rect.top, height: box.rect.height } : lastGood
          }
          if (anchor) {
            if (!floatRef.current || !floatRef.current.isConnected) {
              const float = document.createElement('span')
              float.className = 'ap-side-float'
              float.title = '正在工作'
              document.body.appendChild(float)
              floatRef.current = float
            }
            floatRef.current.style.left = `${Math.round(anchor.right - 13)}px`
            floatRef.current.style.top = `${Math.round(anchor.top + (anchor.height || 14) / 2 - 7)}px`
          } else {
            dropFloat()
          }
          const sig = JSON.stringify([info, visible, occluded, onTop, Boolean(anchor)])
          if (sig !== lastSig) {
            lastSig = sig
            report({ ...info, visible, occluded, onTop, floated: Boolean(anchor) })
          }
        }
        sample()
        const timer = setInterval(sample, 500)
        return () => {
          stopped = true
          clearInterval(timer)
          dropFloat()
        }
      }, [cli, busy])
      return h('span', { className: `ap-side${busy ? ' is-busy' : ''}`, ref: hostRef, 'data-ap-cli': cli },
        h(Icon, { ...rest, cli }),
        // 转圈画在图标自己的格子里（用绝对定位叠在图标上），不再作为「图标旁边的兄弟节点」——
        // 宿主在选中该行时可能换渲染路径/裁剪宽度，兄弟节点会被吃掉，而叠在图标上的不会。
        busy ? h('span', { className: 'ap-side-ring', title: '正在工作', role: 'img', 'aria-label': '正在工作' }) : null);
    }

    const ClaudePanel = () => h(Boundary, null, h(Panel, { cli: 'claude' }));
    const CodexPanel = () => h(Boundary, null, h(Panel, { cli: 'codex' }));
    const HermesPanel = () => h(Boundary, null, h(Panel, { cli: 'hermes' }));
    const PiPanel = () => h(Boundary, null, h(Panel, { cli: 'pi' }));
    const OpenClawPanel = () => h(Boundary, null, h(Panel, { cli: 'openclaw' }));
    const OpenCodePanel = () => h(Boundary, null, h(Panel, { cli: 'opencode' }));
    const McodePanel = () => h(Boundary, null, h(Panel, { cli: 'mcode' }));
    const KimiPanel = () => h(Boundary, null, h(Panel, { cli: 'kimi' }));
    const ClaudeIcon = (props) => h(SidebarIcon, { ...props, cli: 'claude' });
    const CodexIcon = (props) => h(SidebarIcon, { ...props, cli: 'codex' });
    const HermesIcon = (props) => h(SidebarIcon, { ...props, cli: 'hermes' });
    const PiIcon = (props) => h(SidebarIcon, { ...props, cli: 'pi' });
    const OpenClawIcon = (props) => h(SidebarIcon, { ...props, cli: 'openclaw' });
    const OpenCodeIcon = (props) => h(SidebarIcon, { ...props, cli: 'opencode' });
    const McodeIcon = (props) => h(SidebarIcon, { ...props, cli: 'mcode' });
    const KimiIcon = (props) => h(SidebarIcon, { ...props, cli: 'kimi' });

    // ---------- 模型枢纽（apihub）设置页 ----------
    const HUB_CSS = `
.ap-hub{--hb-ink:var(--dsw-text-primary,#e6edf3);--hb-sec:var(--dsw-text-secondary,#cbd5e1);--hb-mut:var(--dsw-text-muted,#94a3b8);--hb-line:var(--dsw-alias-border-l3,rgba(var(--hb-slate-rgb,148,163,184),.2));position:relative;flex:1 1 auto;width:100%;height:100%;max-height:100vh;min-height:0;box-sizing:border-box;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:0 24px 56px;color:var(--hb-ink);font-family:var(--ap-font);font-size:13.5px;line-height:1.55;background:transparent;scrollbar-width:thin;scrollbar-color:rgba(var(--hb-slate-rgb,148,163,184),.28) transparent}
.ap-hub *{box-sizing:border-box}
.hb-wrap{max-width:1240px;margin:0 auto;padding-top:16px}
.ap-hub h1,.ap-hub h2,.ap-hub h3{margin:0}
.ap-hub code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px}
.ap-hub .muted{color:var(--hb-mut);font-size:12px}
.ap-hub .row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.ap-hub .grow{flex:1 1 auto}
.hb-hero{position:relative;border-radius:12px;border:1px solid var(--hb-line);padding:16px 18px 15px;background:rgba(var(--hb-slate-rgb,148,163,184),.05);color:var(--hb-ink)}
.hb-hero-grid{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(300px,.8fr);gap:24px;align-items:center}
.hb-brandline{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px}
.hb-brandmark{display:inline-flex;align-items:center;gap:8px;font-size:20px;font-weight:700;line-height:1.3;color:var(--hb-ink)}
.hb-brandmark svg{color:var(--ap-accent)}
.hb-live{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;border-radius:8px;font-size:11px;font-weight:500;line-height:1.6;border:1px solid var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.06);color:var(--hb-sec)}
.hb-live i{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--hb-mut)}
.hb-live.is-ok{color:var(--ap-ok);border-color:rgba(126,224,198,.28);background:rgba(126,224,198,.08)}
.hb-live.is-ok i{background:var(--ap-ok)}
.hb-live.is-warn{color:var(--ap-warn-strong,#fcd34d);border-color:rgba(251,191,36,.28);background:rgba(251,191,36,.08)}
.hb-live.is-warn i{background:var(--ap-warn,#fbbf24)}
.hb-live.is-bad{color:var(--ap-bad-soft,#fda4af);border-color:rgba(251,113,133,.28);background:rgba(251,113,133,.08)}
.hb-live.is-bad i{background:var(--ap-bad,#fb7185)}
.hb-lead{margin:0;max-width:640px;color:var(--hb-sec);font-size:12px;line-height:1.65}
.hb-lead b{color:var(--hb-ink);font-weight:500}
.hb-cta{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:12px}
.ap-hub .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 12px;border-radius:8px;border:1px solid var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.08);color:var(--hb-ink);cursor:pointer;font:inherit;font-size:12px;font-weight:500;line-height:1;white-space:nowrap;transition:background-color .15s,border-color .15s}
.ap-hub .btn:hover:not(:disabled){background:rgba(var(--hb-slate-rgb,148,163,184),.14);border-color:rgba(var(--hb-slate-rgb,148,163,184),.34)}
.ap-hub .btn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--ap-accent-ring)}
.ap-hub .btn.pri{background:var(--ap-accent);border-color:var(--ap-accent);color:var(--ap-on-accent,#1b130c);font-weight:700}
.ap-hub .btn.pri:hover:not(:disabled){background:var(--ap-accent-hover,#e3a677);border-color:var(--ap-accent-hover,#e3a677)}
.ap-hub .btn.danger{color:var(--ap-bad,#fb7185);border-color:rgba(251,113,133,.28);background:rgba(251,113,133,.07)}
.ap-hub .btn.danger:hover:not(:disabled){background:rgba(251,113,133,.13);border-color:rgba(251,113,133,.4)}
.ap-hub .btn.ghost{background:transparent;border-color:rgba(var(--hb-slate-rgb,148,163,184),.2);color:var(--hb-sec)}
.ap-hub .btn:disabled{opacity:.45;cursor:default}
.ap-hub .btn.lg{height:32px;padding:0 14px;border-radius:8px;font-size:12px}
.hb-trust{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:12px;color:var(--hb-mut);font-size:11px}
.hb-trust span{display:inline-flex;align-items:center;gap:5px}
.hb-trust svg{color:var(--hb-mut);flex:none}
.hb-map{position:relative;border-radius:12px;border:1px solid var(--hb-line);padding:14px 14px 12px;background:rgba(var(--hb-slate-rgb,148,163,184),.04)}
.hb-map:before{content:'';position:absolute;left:50%;top:52px;bottom:46%;width:1px;background:rgba(var(--hb-slate-rgb,148,163,184),.24);pointer-events:none}
.hb-map-core{position:relative;display:flex;align-items:center;justify-content:center;gap:8px;margin:0 auto 12px;width:fit-content;padding:6px 12px 6px 10px;border-radius:8px;color:var(--hb-ink);font-weight:700;font-size:12px;border:1px solid var(--ap-accent-line);background:var(--ap-accent-soft)}
.hb-map-core svg{color:var(--ap-accent)}
.hb-map-grid{position:relative;display:flex;flex-wrap:wrap;justify-content:center;gap:8px}
.hb-map-node{position:relative;display:flex;flex-direction:column;align-items:center;gap:4px;padding:8px 5px;border-radius:8px;border:1px solid var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.04);min-width:0;flex:0 0 calc((100% - 16px)/3);transition:border-color .15s,background-color .15s}
.hb-map-node:hover{background:rgba(var(--hb-slate-rgb,148,163,184),.09);border-color:rgba(var(--hb-slate-rgb,148,163,184),.32)}
.hb-map-name{font-size:11px;line-height:1.2;color:var(--hb-sec);font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.hb-map-dot{position:absolute;right:7px;top:7px;width:6px;height:6px;border-radius:50%;background:var(--ap-ok)}
.hb-map-dot.off{background:rgba(var(--hb-slate-rgb,148,163,184),.35)}
.hb-seat-logo{flex:0 0 auto;display:inline-grid;place-items:center;border-radius:8px;border:1px solid rgba(var(--hb-rgb,148,163,184),.28);background:rgba(var(--hb-rgb,148,163,184),.12)}
.hb-seat-logo img{display:block;object-fit:contain;pointer-events:none}
.hb-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:12px 0}
.hb-metric{position:relative;display:flex;align-items:flex-start;gap:10px;min-width:0;padding:13px 14px;border-radius:12px;border:1px solid var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.045);overflow:hidden}
.hb-metric-ico{flex:0 0 auto;display:grid;place-items:center;width:34px;height:34px;border-radius:8px;color:var(--hb-mut);border:1px solid var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.08)}
.hb-metric-body{min-width:0;flex:1 1 auto}
.hb-metric-k{font-size:12px;font-weight:500;color:var(--hb-mut)}
.hb-metric-v{margin-top:2px;font-size:20px;font-weight:700;line-height:1.25;color:var(--hb-ink);font-variant-numeric:tabular-nums;white-space:nowrap}
.hb-metric-v small{margin-left:3px;font-size:12px;font-weight:500;color:var(--hb-mut)}
.hb-metric-s{margin-top:2px;font-size:11px;color:var(--hb-mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hb-metric-s b{font-weight:500;color:var(--hb-sec)}
.hb-tabs{display:flex;gap:4px;padding:4px;margin:0 0 12px;width:fit-content;max-width:100%;border-radius:12px;border:1px solid var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.045);overflow-x:auto}
.hb-tab{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-radius:8px;border:1px solid transparent;background:transparent;color:var(--hb-sec);cursor:pointer;font:inherit;font-size:12px;font-weight:500;white-space:nowrap;transition:background-color .15s,color .15s}
.hb-tab svg{opacity:.8}
.hb-tab:hover{background:rgba(var(--hb-slate-rgb,148,163,184),.1);color:var(--hb-ink)}
.hb-tab:focus-visible{outline:none;box-shadow:0 0 0 2px var(--ap-accent-ring)}
.hb-tab.is-on{background:var(--ap-accent-soft);color:var(--ap-accent);border-color:var(--ap-accent-line);font-weight:700}
.hb-tab.is-on svg{opacity:1}
.hb-tab-n{display:inline-grid;place-items:center;min-width:19px;height:19px;padding:0 5px;border-radius:8px;font-size:11px;line-height:1;font-weight:500;background:rgba(var(--hb-slate-rgb,148,163,184),.14);color:var(--hb-sec)}
.hb-tab.is-on .hb-tab-n{background:var(--ap-accent);color:var(--ap-on-accent,#1b130c);font-weight:700}
.ap-hub .card,.hb-panel{position:relative;border:1px solid var(--hb-line);border-radius:12px;padding:16px 18px;margin-bottom:12px;background:rgba(var(--hb-slate-rgb,148,163,184),.04)}
.hb-panel-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.hb-panel-head>.grow{flex:1 1 220px;min-width:0}
.hb-panel-ico{display:grid;place-items:center;width:32px;height:32px;border-radius:8px;flex:none;color:var(--hb-sec);border:1px solid var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.08)}
.hb-panel-title{font-size:15px;font-weight:700}
.hb-panel-sub{margin-top:2px;color:var(--hb-mut);font-size:12px}
.hb-pill{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:8px;border:1px solid var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.08);color:var(--hb-sec);font-size:11px;font-weight:500;line-height:1.5;white-space:nowrap}
.hb-pill.ok{color:var(--ap-ok);border-color:rgba(126,224,198,.28);background:rgba(126,224,198,.08)}
.hb-pill.warn{color:var(--ap-warn-strong,#fcd34d);border-color:rgba(251,191,36,.28);background:rgba(251,191,36,.08)}
.hb-pill.bad{color:var(--ap-bad-soft,#fda4af);border-color:rgba(251,113,133,.28);background:rgba(251,113,133,.08)}
.hb-pill.blue{color:var(--hb-sec);border-color:var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.08)}
.hb-pill.violet{color:var(--hb-mut);border-color:var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.05)}
.hb-dot{width:6px;height:6px;border-radius:50%;background:currentColor;display:inline-block}
.hb-usage-stack{height:12px;display:flex;gap:3px;padding:2px;border-radius:8px;background:rgba(var(--hb-slate-rgb,148,163,184),.08);border:1px solid var(--hb-line);overflow:hidden}
.hb-usage-seg{min-width:3px;height:100%;border-radius:8px;transition:width .3s ease}
.hb-usage-legend{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:10px}
.hb-legend-it{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--hb-mut)}
.hb-legend-it b{color:var(--hb-sec);font-weight:500}
.hb-legend-it i{width:7px;height:7px;border-radius:2px;display:inline-block}
.hb-usage-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
.hb-usage-card{position:relative;overflow:hidden;min-width:0;padding:14px 14px 12px;border-radius:12px;border:1px solid rgba(var(--hb-rgb,148,163,184),.24);background:rgba(var(--hb-slate-rgb,148,163,184),.04);transition:border-color .15s,background-color .15s}
.hb-usage-card:hover{border-color:rgba(var(--hb-rgb,148,163,184),.45);background:rgba(var(--hb-slate-rgb,148,163,184),.06)}
.hb-usage-head{position:relative;display:flex;align-items:center;gap:9px;min-width:0}
.hb-usage-name{font-size:13.5px;font-weight:700;color:var(--hb-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hb-usage-agent{margin-top:1px;font-size:11px;color:var(--hb-mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hb-usage-state{margin-left:auto;flex:none}
.hb-usage-main{position:relative;display:flex;align-items:flex-end;justify-content:space-between;gap:8px;margin-top:12px;flex-wrap:wrap}
.hb-usage-big{font-size:20px;line-height:1.2;font-weight:700;color:var(--hb-ink);font-variant-numeric:tabular-nums}
.hb-usage-unit{margin-left:4px;font-size:11px;color:var(--hb-mut)}
.hb-usage-tokens{text-align:right;font-size:12px;line-height:1.3;font-weight:500;color:rgb(var(--hb-rgb,148,163,184));font-variant-numeric:tabular-nums}
.hb-usage-tokens small{display:block;font-size:11px;color:var(--hb-mut);font-weight:400}
.hb-usage-bar{position:relative;height:4px;margin-top:10px;border-radius:8px;background:rgba(var(--hb-slate-rgb,148,163,184),.14);overflow:hidden}
.hb-usage-bar>span{display:block;height:100%;min-width:0;border-radius:8px;background:rgb(var(--hb-rgb,148,163,184))}
.hb-usage-foot{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin-top:10px;font-size:11px;color:var(--hb-mut);line-height:1.45}
.hb-usage-foot b{color:var(--hb-sec);font-weight:500}
.hb-usage-foot .is-good{color:var(--ap-ok)}
.hb-usage-foot .is-warn{color:var(--ap-warn-strong,#fcd34d)}
.hb-usage-foot .is-bad{color:var(--ap-bad-soft,#fda4af)}
.hb-usage-meta{position:relative;display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px dashed rgba(var(--hb-slate-rgb,148,163,184),.18);font-size:11px;color:var(--hb-mut)}
.hb-usage-meta span{display:inline-flex;align-items:center;gap:4px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hb-direct{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:12px;padding:10px 12px;border-radius:12px;border:1px dashed var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.035);color:var(--hb-mut);font-size:12px}
.hb-direct b{color:var(--hb-ink);font-weight:700}
.hb-footnote{margin-top:10px;font-size:11px;color:var(--hb-mut);line-height:1.6}
.hb-alert{display:flex;gap:9px;align-items:flex-start;padding:9px 12px;border-radius:12px;margin-bottom:10px;font-size:12px;line-height:1.55;border:1px solid}
.hb-alert.is-err{color:var(--ap-alert-err-text,#fecdd3);border-color:rgba(251,113,133,.28);background:var(--ap-alert-err-bg,rgba(136,19,55,.22))}
.hb-alert.is-ok{color:var(--ap-ok);border-color:rgba(126,224,198,.25);background:rgba(126,224,198,.06)}
.hb-alert.is-warn{color:var(--ap-alert-warn-text,#fde68a);border-color:rgba(251,191,36,.25);background:var(--ap-alert-warn-bg,rgba(120,53,15,.20))}
.hb-alert b{font-weight:700}
.hb-alert-ico{flex:none;margin-top:1px}
.ap-hub .err{padding:9px 12px;border-radius:12px;background:var(--ap-alert-err-bg,rgba(136,19,55,.22));border:1px solid rgba(251,113,133,.3);color:var(--ap-alert-err-text,#fecdd3);margin-bottom:10px;white-space:pre-wrap;font-size:12px}
.ap-hub .ok{padding:9px 12px;border-radius:12px;background:rgba(126,224,198,.06);border:1px solid rgba(126,224,198,.25);color:var(--ap-ok);margin-bottom:10px;white-space:pre-wrap;font-size:12px}
.hb-loader{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;min-height:56vh;padding:26px;text-align:center}
.hb-orbit-load{position:relative;width:52px;height:52px;border-radius:50%;display:grid;place-items:center;color:var(--hb-mut);border:1px solid var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.05)}
.hb-orbit-load:before{content:'';position:absolute;inset:-6px;border-radius:50%;border:2px solid transparent;border-top-color:var(--ap-accent);border-right-color:var(--ap-accent-line);animation:hbspin 1.2s linear infinite}
@keyframes hbspin{to{transform:rotate(360deg)}}
.hb-loader-title{font-size:15px;font-weight:700;color:var(--hb-ink)}
.hb-loader-sub{max-width:440px;font-size:12px;color:var(--hb-mut);line-height:1.7}
.hb-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:26px 16px;text-align:center;border-radius:12px;border:1px dashed rgba(var(--hb-slate-rgb,148,163,184),.24);background:rgba(var(--hb-slate-rgb,148,163,184),.03)}
.hb-empty-ico{display:grid;place-items:center;width:40px;height:40px;border-radius:8px;color:var(--hb-mut);border:1px solid var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.08);margin-bottom:2px}
.hb-empty b{font-size:13.5px;color:var(--hb-ink);font-weight:500}
.hb-empty span{font-size:12px;color:var(--hb-mut);max-width:380px;line-height:1.6}
.hb-toolbar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.hb-toolbar-note{font-size:12px;color:var(--hb-mut);display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.hb-table-wrap{border:1px solid var(--hb-line);border-radius:12px;overflow-x:auto;background:rgba(var(--hb-slate-rgb,148,163,184),.025)}
.ap-hub table{width:100%;border-collapse:collapse;font-size:12px}
.ap-hub th,.ap-hub td{text-align:left;padding:9px 10px;border-bottom:1px solid rgba(var(--hb-slate-rgb,148,163,184),.12);vertical-align:middle}
.ap-hub th{padding-top:8px;padding-bottom:8px;color:var(--hb-mut);font-weight:500;font-size:11px;background:rgba(var(--hb-slate-rgb,148,163,184),.05);white-space:nowrap}
.ap-hub tbody tr{transition:background-color .14s}
.ap-hub tbody tr:hover{background:rgba(var(--hb-slate-rgb,148,163,184),.05)}
.ap-hub tbody tr:last-child td{border-bottom:none}
.hb-cell-main{display:flex;align-items:center;gap:8px;min-width:0}
.hb-cell-ico{flex:none;display:grid;place-items:center;width:28px;height:28px;border-radius:8px;border:1px solid rgba(var(--hb-rgb,148,163,184),.22);background:rgba(var(--hb-rgb,148,163,184),.10);color:rgb(var(--hb-rgb,148,163,184))}
.hb-cell-name{font-weight:500;color:var(--hb-ink);line-height:1.4}
.hb-cell-note{font-size:11px;color:var(--hb-mut);margin-top:1px;line-height:1.45}
.hb-cell-code code{display:inline-block;padding:2px 6px;border-radius:8px;background:rgba(var(--hb-slate-rgb,148,163,184),.09);color:var(--hb-sec);max-width:290px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:middle}
.hb-row-actions{display:flex;gap:6px;justify-content:flex-end}
.ap-hub .tag{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:8px;background:rgba(var(--hb-slate-rgb,148,163,184),.10);border:1px solid var(--hb-line);font-size:11px;font-weight:500;color:var(--hb-sec);margin-right:4px;white-space:nowrap}
.ap-hub .tag.ok{background:rgba(126,224,198,.08);border-color:rgba(126,224,198,.26);color:var(--ap-ok)}
.ap-hub .tag.warn{background:rgba(251,191,36,.08);border-color:rgba(251,191,36,.26);color:var(--ap-warn,#fbbf24)}
.ap-hub .tag.bad{background:rgba(251,113,133,.08);border-color:rgba(251,113,133,.26);color:var(--ap-bad,#fb7185)}
.ap-hub input[type=text],.ap-hub input[type=password],.ap-hub input[type=number],.ap-hub select,.ap-hub textarea{background:rgba(var(--hb-slate-rgb,148,163,184),.08);border:1px solid rgba(var(--hb-slate-rgb,148,163,184),.25);border-radius:8px;color:var(--hb-ink);padding:6px 8px;font:inherit;font-size:12px;min-width:0;outline:none;transition:border-color .15s}
.ap-hub input:focus,.ap-hub select:focus,.ap-hub textarea:focus{border-color:var(--ap-accent-line);box-shadow:0 0 0 3px var(--ap-accent-ring)}
.ap-hub select{background:var(--dsw-specific-input-major,#151b23);color:var(--dsw-text-primary,#e2e8f0);cursor:pointer}
.ap-hub select option{background-color:var(--dsw-specific-input-major,#151b23);color:var(--dsw-text-primary,#e2e8f0)}
.ap-hub select option:checked{background-color:var(--dsw-alias-card-fill-hover,#3a3129);color:var(--dsw-text-primary,#ffffff)}
.ap-hub select option:disabled{color:var(--dsw-text-muted,#64748b)}
.ap-hub input[type=text],.ap-hub input[type=password]{min-width:180px}
.ap-hub label.fld{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--hb-mut);font-weight:500}
.hb-form{border:1px solid var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.05);border-radius:12px;padding:14px;margin-bottom:12px}
.hb-form-head{display:flex;align-items:center;gap:8px;margin-bottom:10px;color:var(--hb-ink);font-weight:700;font-size:12px}
.ap-hub input[type=checkbox]{accent-color:var(--ap-accent);cursor:pointer}
.hb-seat{border:1px solid var(--hb-line);border-radius:12px;padding:14px 16px;margin-bottom:10px;background:rgba(var(--hb-slate-rgb,148,163,184),.04);transition:border-color .15s}
.hb-seat:hover{border-color:rgba(var(--hb-rgb,148,163,184),.36)}
.hb-seat.direct{border-style:dashed;background:rgba(var(--hb-slate-rgb,148,163,184),.03)}
.hb-seat-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0}
.hb-seat-title{font-size:13.5px;font-weight:700;color:var(--hb-ink)}
.hb-seat-desc{font-size:11px;color:var(--hb-mut);margin-top:2px}
.hb-seat-badges{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-left:auto}
.hb-model-grid{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
.hb-chk{display:inline-flex;align-items:center;gap:6px;padding:4px 8px;border-radius:8px;border:1px solid rgba(var(--hb-slate-rgb,148,163,184),.17);background:rgba(var(--hb-slate-rgb,148,163,184),.04);font-size:11px;color:var(--hb-sec);cursor:pointer;transition:border-color .14s,background-color .14s;user-select:none}
.hb-chk:hover{border-color:var(--ap-accent-line);color:var(--hb-ink)}
.hb-chk.is-on{color:var(--hb-ink);border-color:var(--ap-accent-line);background:var(--ap-accent-soft);font-weight:500}
.hb-chk svg{opacity:.65}
.hb-chk.is-on svg{color:var(--ap-accent);opacity:1}
.hb-seat-foot{display:flex;align-items:flex-end;gap:10px;flex-wrap:wrap;padding-top:10px;border-top:1px dashed rgba(var(--hb-slate-rgb,148,163,184),.18)}
.hb-sync-hero{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.hb-sync-ico{display:grid;place-items:center;flex:none;width:44px;height:44px;border-radius:8px;color:var(--hb-sec);border:1px solid var(--hb-line);background:rgba(var(--hb-slate-rgb,148,163,184),.08)}
.hb-sync-title{font-size:15px;font-weight:700;color:var(--hb-ink)}
.hb-sync-sub{font-size:12px;color:var(--hb-mut);margin-top:3px;line-height:1.65;max-width:740px}
.hb-report{margin-top:12px;padding:12px 14px;border-radius:12px;border:1px solid rgba(126,224,198,.22);background:rgba(126,224,198,.05)}
.hb-report-title{font-size:12px;font-weight:700;color:var(--ap-ok);margin-bottom:6px}
.hb-report-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 18px;font-size:11px;color:var(--hb-sec)}
.hb-report-row{display:flex;align-items:center;gap:5px;min-width:0}
.hb-report-row .ok{color:var(--ap-ok)}
.hb-report-row .fail{color:var(--ap-bad-soft,#fda4af)}
.hb-status-pill{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:8px;font-size:11px;font-weight:700;font-variant-numeric:tabular-nums}
.hb-status-pill.ok{color:var(--ap-ok);background:rgba(126,224,198,.10);border:1px solid rgba(126,224,198,.26)}
.hb-status-pill.bad{color:var(--ap-bad-soft,#fda4af);background:rgba(251,113,133,.10);border:1px solid rgba(251,113,133,.26)}
.hb-status-pill.mid{color:var(--ap-warn-strong,#fcd34d);background:rgba(251,191,36,.10);border:1px solid rgba(251,191,36,.26)}
.hb-recent-time{font-size:11px;color:var(--hb-mut);font-variant-numeric:tabular-nums;white-space:nowrap}
.hb-recent-seat{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;font-weight:500;color:var(--hb-sec)}
.ap-hub .seat{border:1px solid var(--hb-line);border-radius:12px;padding:14px 16px;margin-bottom:10px;background:rgba(var(--hb-slate-rgb,148,163,184),.04)}
.ap-hub .seat.direct{border-style:dashed;background:rgba(var(--hb-slate-rgb,148,163,184),.03)}
.ap-hub .checks{display:flex;flex-wrap:wrap;gap:6px 12px;margin:8px 0}
.ap-hub .chk{display:flex;gap:4px;align-items:center;font-size:12px;cursor:pointer}
.ap-hub .grp-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
@media (max-width:1060px){.hb-hero-grid{grid-template-columns:1fr;gap:18px}.hb-map{max-width:480px}.hb-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.hb-usage-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:680px){.ap-hub{padding:0 16px 48px}.hb-hero{padding:14px 16px}.hb-metrics,.hb-usage-grid,.hb-report-grid{grid-template-columns:1fr}.hb-tabs{width:100%}.hb-seat-badges{margin-left:0}}
`;

    async function hubCall(action, body) {
      const url = action ? `/dsh-ai-panel/hub?action=${encodeURIComponent(action)}` : '/dsh-ai-panel/hub';
      const opt = body === undefined ? { credentials: 'same-origin' }
        : { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
      const res = await fetch(url, opt);
      let data = null;
      try { data = await res.json(); } catch { data = { ok: false, error: `HTTP ${res.status}` }; }
      if (!res.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${res.status}`);
      return data;
    }

    function HubIcon({ size = 16 } = {}) {
      return h('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true, style: { display: 'block', pointerEvents: 'none' } },
        h('g', { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('circle', { cx: 12, cy: 12, r: 2.2 }),
          h('circle', { cx: 5, cy: 6, r: 1.7 }), h('circle', { cx: 19, cy: 6, r: 1.7 }),
          h('circle', { cx: 5, cy: 18, r: 1.7 }), h('circle', { cx: 19, cy: 18, r: 1.7 }),
          h('path', { d: 'M6.4 7.1 10 10.4M17.6 7.1 14 10.4M6.4 16.9 10 13.6M17.6 16.9 14 13.6' })));
    }

    function HubField({ label, children }) {
      return h('label', { className: 'fld' }, h('span', null, label), children);
    }

    const HUB_SEAT_ORDER = ['claude', 'codex', 'hermes', 'pi', 'openclaw', 'opencode', 'kimi'];
    const HUB_SEAT_META = {
      claude: { name: 'Claude Code', role: '推理与长上下文编程', rgb: '245,158,11' },
      codex: { name: 'Codex', role: '工程实现与命令执行', rgb: '56,189,248' },
      hermes: { name: 'Hermes', role: '多模型通用智能体', rgb: '167,139,250' },
      pi: { name: 'Pi', role: '轻快改码与日常问答', rgb: '52,211,153' },
      openclaw: { name: 'OpenClaw', role: '开源个人智能体', rgb: '251,113,133' },
      opencode: { name: 'OpenCode', role: '开源终端编程助手', rgb: '129,140,248' },
      kimi: { name: 'Kimi Code', role: '长上下文编程与多步工具调用', rgb: '163,230,53' },
      mcode: { name: 'MiniMax Code', role: 'MiniMax 官方直连', rgb: '34,211,238' },
    };

    const HUB_ICO_PATHS = {
      overview: ['M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'],
      server: ['M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01M12 7h5M12 17h5'],
      cube: ['M12 3 4 7.5v9L12 21l8-4.5v-9L12 3zM4 7.5l8 4.5 8-4.5M12 12v9'],
      users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75'],
      sync: ['M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4'],
      activity: ['M22 12h-4l-3 8-6-16-3 8H2'],
      spark: ['m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3zM19 17l.7 1.8L21.5 20l-1.8.7L19 22.5l-.7-1.8L16.5 20l1.8-.7L19 17z'],
      bolt: ['m13 2-9 12h7l-1 8 9-12h-7l1-8z'],
      shield: ['M12 3 4 6v6c0 4.5 3.4 7.8 8 9 4.6-1.2 8-4.5 8-9V6l-8-3zM9 12l2 2 4-4'],
      key: ['M15 7a4 4 0 1 1-3.65 5.62L9 15H7v2H5v2H2v-3l7.38-7.38A4 4 0 0 1 15 7zM16.5 7.5h.01'],
      clock: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2'],
      plus: ['M12 5v14M5 12h14'],
      edit: ['M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z'],
      trash: ['M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v5M14 11v5'],
      'check-circle': ['M22 11.1V12a10 10 0 1 1-5.93-9.14M22 4 12 14l-3-3'],
      check: ['M20 6 9 17l-5-5'],
      alert: ['M12 3 2 21h20L12 3zM12 9v5M12 17.5h.01'],
      refresh: ['M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6'],
      sliders: ['M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6'],
      'arrow-right': ['M5 12h14M13 6l6 6-6 6'],
      layers: ['m12 2 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 17l9 5 9-5'],
    };

    function HubIco({ name, size = 18, strokeWidth = 1.8 }) {
      if (name === 'hub') return h(HubIcon, { size });
      const paths = HUB_ICO_PATHS[name] ?? HUB_ICO_PATHS.spark;
      return h('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true, focusable: false, style: { display: 'block', flex: 'none', pointerEvents: 'none' } },
        h('g', { fill: 'none', stroke: 'currentColor', strokeWidth, strokeLinecap: 'round', strokeLinejoin: 'round' },
          paths.map((d, i) => h('path', { key: i, d }))));
    }

    function HubSeatLogo({ cli, size = 16 }) {
      const meta = HUB_SEAT_META[cli] ?? { rgb: '148,163,184' };
      const box = size + 12;
      return h('span', { className: 'hb-seat-logo', 'aria-hidden': true, style: { '--hb-rgb': meta.rgb, width: box, height: box, borderRadius: 8 } },
        h('img', { src: iconUrl(cli), alt: '', width: size, height: size, draggable: false, onError: (e) => { e.currentTarget.style.visibility = 'hidden'; } }));
    }

    function hubCompact(n) {
      const v = Number(n);
      if (!Number.isFinite(v)) return '—';
      const a = Math.abs(v);
      if (a >= 1e9) return `${Number((v / 1e9).toFixed(1))}B`;
      if (a >= 1e6) return `${Number((v / 1e6).toFixed(1))}M`;
      if (a >= 1e4) return `${Number((v / 1e3).toFixed(1))}K`;
      return Math.round(v).toLocaleString('en-US');
    }

    function hubPct(v) {
      const n = Number(v);
      if (v === null || v === undefined || !Number.isFinite(n)) return '—';
      return `${Number(n.toFixed(1))}%`;
    }

    function hubLatency(ms) {
      if (ms === null || ms === undefined || ms === '') return '—';
      const n = Number(ms);
      if (!Number.isFinite(n) || n < 0) return '—';
      if (n >= 1000) return `${Number((n / 1000).toFixed(1))}s`;
      return `${Math.round(n)}ms`;
    }

    function hubShortTime(ts) {
      const raw = String(ts ?? '');
      const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
      return m ? `${m[2]}-${m[3]} ${m[4]}:${m[5]}` : raw.slice(0, 16);
    }

    function hubProtocolRgb(protocol) {
      const p = String(protocol ?? '').toLowerCase();
      if (p.includes('anthropic')) return '245,158,11';
      if (p.includes('responses')) return '167,139,250';
      if (p.includes('gemini')) return '52,211,153';
      if (p.includes('openai')) return '96,165,250';
      return '148,163,184';
    }

    function hubMetaForAgent(agentName) {
      const raw = String(agentName ?? '');
      const key = raw.startsWith('win-') ? raw.slice(4) : raw;
      return HUB_SEAT_META[key] ? { key, ...HUB_SEAT_META[key] } : null;
    }

    function HubSeatEditor({ seat, models, effortChoices, onSaved }) {
      const names = React.useMemo(() => [...new Set(models.filter((m) => m.enabled).map((m) => m.display_name || m.model_id).filter(Boolean))], [models]);
      const [allowed, setAllowed] = React.useState(seat.allowed ?? []);
      const [def, setDef] = React.useState(seat.defaultModel ?? '');
      const [effort, setEffort] = React.useState(seat.effort ?? '');
      const [msg, setMsg] = React.useState(null);
      const [busy, setBusy] = React.useState(false);
      React.useEffect(() => { setAllowed(seat.allowed ?? []); setDef(seat.defaultModel ?? ''); setEffort(seat.effort ?? ''); }, [seat.key, seat.syncedAt]);
      const effortInfo = effortChoices?.[seat.key]?.[def] ?? { options: [], source: 'cli' };
      const effortOptions = effortInfo.options ?? [];
      const meta = HUB_SEAT_META[seat.key] ?? { name: seat.label || seat.key, role: '', rgb: '148,163,184' };
      const toggle = (name, on) => {
        const next = on ? [...new Set([...allowed, name])] : allowed.filter((x) => x !== name);
        setAllowed(next);
        if (on && !def) setDef(name);
        if (!on && def === name) setDef(next[0] ?? '');
        setMsg(null);
      };
      const save = async () => {
        setBusy(true); setMsg(null);
        try {
          await hubCall('assign', { seat: seat.key, allowed, defaultModel: def, effort });
          await onSaved?.();
          setMsg({ ok: true, text: '已保存，点「应用并同步七席」后生效' });
        } catch (e) { setMsg({ ok: false, text: `保存失败：${e.message}` }); } finally { setBusy(false); }
      };
      return h('div', { className: 'hb-seat', style: { '--hb-rgb': meta.rgb } },
        h('div', { className: 'hb-seat-head' },
          h(HubSeatLogo, { cli: seat.key, size: 20 }),
          h('div', { style: { minWidth: 0 } },
            h('div', { className: 'hb-seat-title' }, meta.name),
            h('div', { className: 'hb-seat-desc' }, `${meta.role} · ${seat.agent || `win-${seat.key}`}`)),
          h('div', { className: 'hb-seat-badges' },
            h('span', { className: 'hb-pill violet', title: '接入协议' }, seat.protocol || '—'),
            seat.hasToken
              ? h('span', { className: 'hb-pill ok', title: 'apihub 仅保存此令牌，界面只显示末段' }, h('i', { className: 'hb-dot' }), `令牌就绪 …${seat.tokenTail || ''}`)
              : h('span', { className: 'hb-pill warn' }, h('i', { className: 'hb-dot' }), '尚未分配令牌'))),
        h('div', { className: 'hb-model-grid' },
          names.map((name) => {
            const on = allowed.includes(name);
            return h('label', { key: name, className: `hb-chk${on ? ' is-on' : ''}`, title: name },
              h('input', { type: 'checkbox', checked: on, onChange: (e) => toggle(name, e.target.checked) }),
              h(HubIco, { name: 'cube', size: 13 }),
              h('span', { style: { maxWidth: 230, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, name));
          })),
        h('div', { className: 'hb-seat-foot' },
          h(HubField, { label: '默认模型' }, h('select', { style: { minWidth: 220, maxWidth: 320 }, value: def, onChange: (e) => {
            const next = e.target.value;
            setDef(next); setMsg(null);
            const nextOpts = effortChoices?.[seat.key]?.[next]?.options ?? [];
            if (effort && !nextOpts.includes(effort)) setEffort('');
          } },
            h('option', { value: '' }, '— 请选择默认模型 —'),
            allowed.map((n) => h('option', { key: n, value: n }, n)))),
          h(HubField, { label: `思维档位${effortInfo.source === 'model' ? ' · 来自模型元数据' : ' · 按本席 CLI 支持'}` }, h('select', {
            value: effort,
            style: { width: 184, minWidth: 0 },
            title: effortInfo.source === 'model' ? '选项来自该模型声明的档位（已按本席位 CLI 支持的档位过滤）' : '该模型没有可读的档位元数据，显示本席位 CLI 支持的档位',
            onChange: (e) => { setEffort(e.target.value); setMsg(null); },
          },
            h('option', { value: '' }, '默认（跟随 CLI 配置）'),
            effortOptions.map((lv) => h('option', { key: lv, value: lv }, lv)),
            effort && !effortOptions.includes(effort)
              ? h('option', { key: '__legacy', value: effort }, `${effort}（已保存，不在可选档位）`)
              : null)),
          h('div', { className: 'grow' }),
          msg ? h('span', { style: { fontSize: 11, color: msg.ok ? 'var(--ap-ok)' : 'var(--ap-bad-soft,#fda4af)', flex: '1 1 180px', textAlign: 'right' } }, msg.text) : null,
          h('button', { type: 'button', className: 'btn pri', disabled: busy || !allowed.length || !def, onClick: save },
            h(HubIco, { name: 'check', size: 14 }), busy ? '保存中…' : '保存分配')));
    }

    function HubPanel() {
      const [snap, setSnap] = React.useState(null);
      const [tab, setTab] = React.useState('overview');
      const [loading, setLoading] = React.useState(true);
      const [error, setError] = React.useState('');
      const [notice, setNotice] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [chDraft, setChDraft] = React.useState(null);
      const [mdDraft, setMdDraft] = React.useState(null);
      const [applyReport, setApplyReport] = React.useState(null);

      const load = React.useCallback(async (opts = {}) => {
        const quiet = opts === true || opts?.quiet === true;
        if (!quiet) setLoading(true);
        try { const j = await hubCall(''); setSnap(j); setError(''); }
        catch (e) { setError(String(e?.message ?? e)); }
        finally { if (!quiet) setLoading(false); }
      }, []);
      React.useEffect(() => {
        load();
        const timer = setInterval(() => { if (!document.hidden) load({ quiet: true }); }, 8000);
        const onVisible = () => { if (!document.hidden) load({ quiet: true }); };
        document.addEventListener('visibilitychange', onVisible);
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
      }, [load]);

      const act = async (action, body, okMsg) => {
        setBusy(true); setError(''); setNotice('');
        try {
          const r = await hubCall(action, body);
          if (okMsg) setNotice(okMsg);
          await load({ quiet: true });
          return r;
        } catch (e) { setError(String(e?.message ?? e)); return null; }
        finally { setBusy(false); }
      };
      const submitChannel = async () => {
        const d = chDraft;
        const r = await act('channel', { ...d, id: d.id || 0, priority: Number(d.priority || 100), enabled: d.enabled !== false }, d.id ? '渠道已更新' : '渠道已添加');
        if (r) setChDraft(null);
      };
      const submitModel = async () => {
        const d = mdDraft;
        const r = await act('model', { ...d, id: d.id || 0, channel_id: Number(d.channel_id || 0), context_len: Number(d.context_len || 0), enabled: d.enabled !== false }, d.id ? '模型已更新' : '模型已添加');
        if (r) setMdDraft(null);
      };
      const applyAll = async () => {
        setBusy(true); setError(''); setNotice(''); setApplyReport(null);
        try {
          const r = await hubCall('apply', {});
          setApplyReport(r); setNotice('已应用到 apihub，并同步七席配置（写前已备份）');
          setTab('sync');
          await load({ quiet: true });
        } catch (e) { setError(String(e?.message ?? e)); } finally { setBusy(false); }
      };

      if (!snap) {
        return h('div', { className: 'ap-hub' }, h('style', null, HUB_CSS),
          h('div', { className: 'hb-wrap' }, h('div', { className: 'hb-loader', role: 'status' },
            h('div', { className: 'hb-orbit-load' }, h(HubIco, { name: 'hub', size: 26 })),
            h('div', { className: 'hb-loader-title' }, loading ? '正在连接模型枢纽…' : '暂时还没连上模型枢纽'),
            h('div', { className: 'hb-loader-sub' }, loading ? '检查 apihub 网关与管理接口，就绪后自动进入。' : '页面每 8 秒自动重试，apihub 恢复后会直接进入，不用手动刷新。'),
            error && !loading ? h('div', { className: 'hb-alert is-err', style: { maxWidth: 640, width: '100%', textAlign: 'left', marginTop: 4, marginBottom: 0 } },
              h('span', { className: 'hb-alert-ico' }, h(HubIco, { name: 'alert', size: 16 })),
              h('div', null, h('b', null, '连接失败：'), error)) : null,
            !loading ? h('button', { type: 'button', className: 'btn pri lg', onClick: () => load() }, h(HubIco, { name: 'refresh', size: 15 }), '立即重试') : null)));
      }

      const channels = snap.channels ?? [];
      const models = snap.models ?? [];
      const seats = snap.seats ?? [];
      const protocols = snap.protocols ?? [];
      const mcode = snap.mcode ?? {};
      const usage = snap.usage ?? null;
      const gateway = snap.gateway ?? {};
      const admin = snap.admin ?? {};
      const usageReady = Boolean(usage && usage.totals);
      const totals = usage?.totals ?? null;
      const enabledChannels = channels.filter((c) => c.enabled).length;
      const enabledModels = models.filter((m) => m.enabled);
      const uniqueEnabled = new Set(enabledModels.map((m) => m.display_name || m.model_id).filter(Boolean)).size;
      const hasTokenCount = seats.filter((s) => s.hasToken).length;
      const modelNames = [...new Set(enabledModels.map((m) => m.display_name || m.model_id).filter(Boolean))];
      const activeSeats = usage?.seats ?? {};

      const hero = h('section', { className: 'hb-hero' },
        h('div', { className: 'hb-hero-grid' },
          h('div', { className: 'hb-hero-copy' },
            h('div', { className: 'hb-brandline' },
              h('h1', { className: 'hb-brandmark' }, h(HubIco, { name: 'hub', size: 18 }), '模型枢纽'),
              gateway.reachable ? h('span', { className: 'hb-live is-ok' }, h('i'), '网关在线') : h('span', { className: 'hb-live is-bad' }, h('i'), '网关不可达'),
              admin.available ? h('span', { className: 'hb-live is-ok' }, h('i'), '管理接口已连接') : h('span', { className: 'hb-live is-warn' }, h('i'), '管理接口未连接'),
              h('span', { className: 'hb-live', title: gateway.baseUrl || '未配置 router.baseUrl', style: { fontFamily: 'ui-monospace,Consolas,monospace' } }, gateway.baseUrl || '未配置 router.baseUrl')),
            h('p', { className: 'hb-lead' },
              '七个席位共用一套模型入口：渠道和密钥只在这里配置一次，各席位各自获得独立令牌、默认模型与可用模型清单。'),
            h('div', { className: 'hb-cta' },
              h('button', { type: 'button', className: 'btn pri lg', disabled: busy || !seats.length, onClick: applyAll }, h(HubIco, { name: busy ? 'refresh' : 'bolt', size: 15 }), busy ? '同步中…' : '应用并同步七席'),
              h('button', { type: 'button', className: 'btn lg', disabled: loading, onClick: () => load() }, h(HubIco, { name: 'refresh', size: 15 }), loading ? '刷新中…' : '刷新状态'),
              h('button', { type: 'button', className: 'btn lg', onClick: () => setTab('channels') }, h(HubIco, { name: 'sliders', size: 15 }), '管理渠道')),
            h('div', { className: 'hb-trust' },
              h('span', null, h(HubIco, { name: 'shield', size: 13 }), '密钥加密存于 apihub'),
              h('span', null, h(HubIco, { name: 'key', size: 13 }), '每席独立令牌'),
              h('span', null, h(HubIco, { name: 'check-circle', size: 13 }), '写配置前自动备份'),
              h('span', null, h(HubIco, { name: 'cube', size: 13 }), '模型清单统一维护'))),
          h('div', { className: 'hb-map', 'aria-label': '七个席位统一接入 apihub 模型网关' },
            h('div', { className: 'hb-map-core' }, h(HubIco, { name: 'hub', size: 18 }), 'apihub · 模型网关'),
            h('div', { className: 'hb-map-grid' }, HUB_SEAT_ORDER.map((key) => {
              const meta = HUB_SEAT_META[key];
              const seat = seats.find((s) => s.key === key);
              const on = Boolean(seat?.hasToken);
              return h('div', { key, className: 'hb-map-node', title: `${meta.name} · ${on ? '令牌已分配' : '待配置令牌'}`, style: { '--hb-rgb': meta.rgb } },
                h(HubSeatLogo, { cli: key, size: 22 }),
                h('span', { className: 'hb-map-name' }, meta.name),
                h('i', { className: `hb-map-dot${on ? '' : ' off'}` }));
            })),
            h('div', { style: { position: 'relative', marginTop: 10, textAlign: 'center', fontSize: 11, color: 'var(--hb-mut)', lineHeight: 1.6 } }, '七席共享一个模型入口 · MiniMax Code 直连官方'))));

      const alerts = [];
      if (error) alerts.push(h('div', { key: 'err', className: 'hb-alert is-err', role: 'alert' },
        h('span', { className: 'hb-alert-ico' }, h(HubIco, { name: 'alert', size: 16 })),
        h('div', null, h('b', null, '操作未完成：'), error)));
      if (notice) alerts.push(h('div', { key: 'ok', className: 'hb-alert is-ok', role: 'status' },
        h('span', { className: 'hb-alert-ico' }, h(HubIco, { name: 'check-circle', size: 16 })),
        h('div', null, notice)));
      if (!error && (!gateway.reachable || !admin.available)) alerts.push(h('div', { key: 'warn', className: 'hb-alert is-warn' },
        h('span', { className: 'hb-alert-ico' }, h(HubIco, { name: 'alert', size: 16 })),
        h('div', null, h('b', null, '模型枢纽部分不可用：'), gateway.error || admin.error || '正在等待网关或管理接口就绪，页面每 8 秒自动重试。')));

      const metrics = h('div', { className: 'hb-metrics' },
        h('div', { className: 'hb-metric' },
          h('div', { className: 'hb-metric-ico' }, h(HubIco, { name: 'server', size: 19 })),
          h('div', { className: 'hb-metric-body' },
            h('div', { className: 'hb-metric-k' }, '渠道池 · 已启用'),
            h('div', { className: 'hb-metric-v' }, String(enabledChannels), h('small', null, `/ ${channels.length} 条`)),
            h('div', { className: 'hb-metric-s' }, `共 ${channels.length} 条渠道 · 密钥仅显示指纹`))),
        h('div', { className: 'hb-metric' },
          h('div', { className: 'hb-metric-ico' }, h(HubIco, { name: 'cube', size: 19 })),
          h('div', { className: 'hb-metric-body' },
            h('div', { className: 'hb-metric-k' }, '可用模型 · 按名称去重'),
            h('div', { className: 'hb-metric-v' }, String(uniqueEnabled), h('small', null, '个')),
            h('div', { className: 'hb-metric-s' }, `${models.length} 条渠道映射 · ${enabledModels.length} 条启用`))),
        h('div', { className: 'hb-metric' },
          h('div', { className: 'hb-metric-ico' }, h(HubIco, { name: 'users', size: 19 })),
          h('div', { className: 'hb-metric-body' },
            h('div', { className: 'hb-metric-k' }, '枢纽席位 · 令牌就绪'),
            h('div', { className: 'hb-metric-v' }, String(hasTokenCount), h('small', null, `/ ${seats.length} 席`)),
            h('div', { className: 'hb-metric-s' }, '各自独立令牌、默认模型与可用清单'))),
        h('div', { className: 'hb-metric' },
          h('div', { className: 'hb-metric-ico' }, h(HubIco, { name: 'activity', size: 19 })),
          h('div', { className: 'hb-metric-body' },
            h('div', { className: 'hb-metric-k' }, '累计调用 · 七席合计'),
            h('div', { className: 'hb-metric-v' }, usageReady ? hubCompact(totals.requests) : '—', usageReady ? h('small', null, '次') : null),
            h('div', { className: 'hb-metric-s' }, usageReady ? `${formatTokens(totals.totalTokens)} tokens · 成功率 ${hubPct(totals.successRate)}` : '管理接口就绪后显示用量'))));

      const tabDefs = [
        ['overview', '总览与用量', 'activity', null],
        ['channels', '渠道 / 供应商', 'server', channels.length],
        ['models', '模型池', 'cube', models.length],
        ['seats', '席位分配', 'users', `${hasTokenCount}/${seats.length}`],
        ['sync', '同步与记录', 'sync', null],
      ];
      const tabsBar = h('div', { className: 'hb-tabs', role: 'tablist', 'aria-label': '模型枢纽分区' },
        tabDefs.map(([k, label, ico, n]) => h('button', { key: k, type: 'button', role: 'tab', 'aria-selected': tab === k, className: `hb-tab${tab === k ? ' is-on' : ''}`, onClick: () => setTab(k) },
          h(HubIco, { name: ico, size: 16 }), label, n !== null ? h('span', { className: 'hb-tab-n' }, String(n)) : null)));

      let body = null;
      if (tab === 'overview') {
        const activeList = HUB_SEAT_ORDER.map((key) => ({ key, meta: HUB_SEAT_META[key], data: activeSeats[key] })).filter((x) => x.data && x.data.requests > 0);
        const totalRequests = usageReady ? (totals.requests || 0) : 0;
        let usageBlock = null;
        if (!usageReady) {
          usageBlock = h('div', { className: 'hb-empty' },
            h('div', { className: 'hb-empty-ico' }, h(HubIco, { name: 'activity', size: 21 })),
            h('b', null, '用量数据暂时读不到'),
            h('span', null, gateway.error || admin.error || '管理接口恢复后会自动显示，无需刷新页面。'));
        } else if (!activeList.length) {
          usageBlock = h('div', { className: 'hb-empty' },
            h('div', { className: 'hb-empty-ico' }, h(HubIco, { name: 'activity', size: 21 })),
            h('b', null, '还没有七席调用记录'),
            h('span', null, totalRequests > 0 ? `另有 ${totalRequests} 次请求未映射到这七个席位。` : '从派塔台对话后，这里会按席位汇总调用次数与 token。'));
        } else {
          usageBlock = h('div', null,
            h('div', { className: 'hb-usage-stack', role: 'img', 'aria-label': '七席调用次数占比' }, activeList.map(({ key, meta, data }) => {
              const pct = totalRequests > 0 ? Math.max(0, Math.min(100, data.requests / totalRequests * 100)) : 0;
              return h('span', { key, className: 'hb-usage-seg', title: `${meta.name}：${data.requests} 次（${hubPct(pct)}）`, style: { width: `${pct}%`, background: `rgb(${meta.rgb})`, color: `rgb(${meta.rgb})` } });
            })),
            h('div', { className: 'hb-usage-legend' },
              activeList.map(({ key, meta, data }) => h('span', { key, className: 'hb-legend-it' },
                h('i', { style: { background: `rgb(${meta.rgb})` } }), meta.name, h('b', null, `${hubCompact(data.requests)} 次`), `· ${formatTokens(data.totalTokens)} tokens`)),
              h('span', { className: 'hb-legend-it' }, h(HubIco, { name: 'activity', size: 12 }), '成功率 ', h('b', null, hubPct(totals.successRate)), `· 失败 ${hubCompact(totals.errors)} 次`)));
        }

        const cards = h('div', { className: 'hb-usage-grid', style: { marginTop: 16 } }, HUB_SEAT_ORDER.map((key) => {
          const meta = HUB_SEAT_META[key];
          const cfg = seats.find((s) => s.key === key) ?? {};
          const s = activeSeats[key] ?? {};
          const hasToken = Boolean(cfg.hasToken);
          const allowedCount = Array.isArray(cfg.allowed) ? cfg.allowed.length : 0;
          const requests = s.requests ?? 0;
          const pct = usageReady && totals.requests > 0 ? requests / totals.requests * 100 : 0;
          const rate = s.successRate;
          const rateClass = rate === null || rate === undefined ? '' : (rate >= 90 ? 'is-good' : rate >= 70 ? 'is-warn' : 'is-bad');
          const stateText = !hasToken ? (requests > 0 ? '历史调用 · 无令牌' : '待配置令牌') : (!usageReady ? '令牌就绪 · 用量待读' : (requests > 0 ? '已有调用' : '待首次调用'));
          const stateClass = !hasToken ? 'warn' : (requests > 0 ? 'ok' : 'blue');
          return h('div', { key, className: 'hb-usage-card', style: { '--hb-rgb': meta.rgb } },
            h('div', { className: 'hb-usage-head' },
              h(HubSeatLogo, { cli: key, size: 20 }),
              h('div', { style: { minWidth: 0 } },
                h('div', { className: 'hb-usage-name' }, meta.name),
                h('div', { className: 'hb-usage-agent', title: `${cfg.agent || `win-${key}`} · 已分配 ${allowedCount} 个模型` }, `${cfg.agent || `win-${key}`} · ${allowedCount} 个模型`)),
              h('span', { className: `hb-usage-state hb-pill ${stateClass}` }, h('i', { className: 'hb-dot' }), stateText)),
            h('div', { className: 'hb-usage-main' },
              h('div', null, h('span', { className: 'hb-usage-big' }, usageReady ? hubCompact(requests) : '—'), usageReady ? h('span', { className: 'hb-usage-unit' }, '次') : null),
              h('div', { className: 'hb-usage-tokens' }, usageReady ? formatTokens(s.totalTokens) : '—', h('small', null, 'Tokens 总量'))),
            h('div', { className: 'hb-usage-bar', title: usageReady ? `占七席总调用 ${hubPct(pct)}` : '等待用量数据' },
              h('span', { style: { width: `${usageReady ? Math.max(0, Math.min(100, pct)) : 0}%` } })),
            usageReady
              ? h('div', { className: 'hb-usage-foot' },
                h('span', null, '输入 ', h('b', null, formatTokens(s.promptTokens))),
                h('span', null, '输出 ', h('b', null, formatTokens(s.completionTokens))),
                h('span', { className: rateClass }, `成功率 ${hubPct(rate)}`),
                (s.errors ?? 0) > 0 ? h('span', { className: 'is-bad' }, `失败 ${hubCompact(s.errors)} 次`) : null)
              : h('div', { className: 'hb-usage-foot' }, '管理接口返回后显示输入 / 输出与成功率'),
            h('div', { className: 'hb-usage-meta' },
              h('span', { title: s.lastActive || '' }, h(HubIco, { name: 'clock', size: 11 }), usageReady && s.lastActive ? `最近 ${hubShortTime(s.lastActive)}` : '暂无调用时间'),
              h('span', { title: '最近最多 100 条请求的平均耗时' }, h(HubIco, { name: 'bolt', size: 11 }), `平均 ${usageReady ? hubLatency(s.avgLatencyMs) : '—'}`),
              usageReady && s.lastModel ? h('span', { style: { marginLeft: 'auto', maxWidth: 132 }, title: s.lastModel }, h(HubIco, { name: 'cube', size: 11 }), s.lastModel) : null));
        }));

        const mcodeMeta = HUB_SEAT_META.mcode;
        body = h('div', null,
          h('div', { className: 'hb-panel' },
            h('div', { className: 'hb-panel-head' },
              h('div', { className: 'hb-panel-ico' }, h(HubIco, { name: 'activity', size: 19 })),
              h('div', { className: 'grow' },
                h('div', { className: 'hb-panel-title' }, '各席位用量统计'),
                h('div', { className: 'hb-panel-sub' }, 'apihub 已记录的累计调用 · 七个枢纽席位 · 每 8 秒自动刷新')),
              h('span', { className: 'hb-pill blue' }, h(HubIco, { name: 'clock', size: 12 }), usageReady ? '累计口径' : '等待管理接口')),
            usageBlock,
            cards,
            h('div', { className: 'hb-footnote' }, '统计口径：apihub 已记录的累计请求与 token，按「席位 × 模型」汇总；最近最多 100 条请求用于活跃时间与平均耗时。上游失败或流式中断时 token 可能记为 0，但请求仍会计数。')),
          h('div', { className: 'hb-direct' },
            h(HubSeatLogo, { cli: 'mcode', size: 18 }),
            h('div', { className: 'grow' },
              h('b', null, `${mcodeMeta.name} · 直连 MiniMax 官方`),
              '　不经过模型枢纽，不占枢纽令牌与额度，由 MiniMax Code 自己管理模型。'),
            h('span', { className: 'hb-pill blue' }, h(HubIco, { name: 'bolt', size: 12 }), '官方直连')));
      } else if (tab === 'channels') {
        const rows = channels.map((c) => {
          const rgb = hubProtocolRgb(c.protocol);
          return h('tr', { key: c.id },
            h('td', null, h('div', { className: 'hb-cell-main', style: { '--hb-rgb': rgb } },
              h('span', { className: 'hb-cell-ico' }, h(HubIco, { name: 'server', size: 16 })),
              h('div', { style: { minWidth: 0 } }, h('div', { className: 'hb-cell-name' }, c.name), c.note ? h('div', { className: 'hb-cell-note' }, c.note) : null))),
            h('td', null, h('span', { className: 'hb-pill violet' }, c.protocol)),
            h('td', null, h('div', { className: 'hb-cell-code', title: c.base_url }, h('code', null, c.base_url))),
            h('td', null, h('div', { className: 'hb-cell-code', title: c.key_fp || '' }, h('code', null, c.key_fp || '—'))),
            h('td', null, h('b', null, String(c.priority ?? '—'))),
            h('td', null, c.enabled ? h('span', { className: 'hb-pill ok' }, h('i', { className: 'hb-dot' }), '启用') : h('span', { className: 'hb-pill' }, h('i', { className: 'hb-dot' }), '停用')),
            h('td', null, h('div', { className: 'hb-row-actions' },
              h('button', { type: 'button', className: 'btn', onClick: () => setChDraft({ ...c, api_key: '' }) }, h(HubIco, { name: 'edit', size: 13 }), '编辑'),
              h('button', { type: 'button', className: 'btn danger', disabled: busy, onClick: () => act('channel-delete', { id: c.id }, '渠道已删除') }, h(HubIco, { name: 'trash', size: 13 }), '删除'))));
        });
        let draftBox = null;
        if (chDraft) {
          draftBox = h('div', { className: 'hb-form' },
            h('div', { className: 'hb-form-head' }, h(HubIco, { name: chDraft.id ? 'edit' : 'plus', size: 15 }), chDraft.id ? `编辑渠道 #${chDraft.id}` : '新增渠道（密钥只写不读）'),
            h('div', { className: 'row' },
              h(HubField, { label: '名称' }, h('input', { type: 'text', value: chDraft.name, placeholder: '例如：主渠道', onChange: (e) => setChDraft({ ...chDraft, name: e.target.value }) })),
              h(HubField, { label: '协议' }, h('select', { value: chDraft.protocol, onChange: (e) => setChDraft({ ...chDraft, protocol: e.target.value }) }, protocols.map((p) => h('option', { key: p.v, value: p.v }, p.n)))),
              h(HubField, { label: 'Base URL' }, h('input', { type: 'text', value: chDraft.base_url, placeholder: 'https://…/v1', style: { minWidth: 260 }, onChange: (e) => setChDraft({ ...chDraft, base_url: e.target.value }) }))),
            h('div', { className: 'row', style: { marginTop: 10 } },
              h(HubField, { label: chDraft.id ? 'API Key（留空 = 不修改）' : 'API Key' }, h('input', { type: 'password', autoComplete: 'new-password', value: chDraft.api_key, placeholder: chDraft.id ? '保持原密钥不变' : '加密保存，不回显', onChange: (e) => setChDraft({ ...chDraft, api_key: e.target.value }) })),
              h(HubField, { label: '优先级（小者优先）' }, h('input', { type: 'number', value: chDraft.priority, style: { width: 100, minWidth: 0 }, onChange: (e) => setChDraft({ ...chDraft, priority: e.target.value }) })),
              h(HubField, { label: '备注' }, h('input', { type: 'text', value: chDraft.note ?? '', placeholder: '可选', onChange: (e) => setChDraft({ ...chDraft, note: e.target.value }) })),
              h('label', { className: 'chk' }, h('input', { type: 'checkbox', checked: chDraft.enabled !== false, onChange: (e) => setChDraft({ ...chDraft, enabled: e.target.checked }) }), '启用'),
              h('div', { className: 'grow' }),
              h('button', { type: 'button', className: 'btn pri', disabled: busy || !chDraft.name || !chDraft.base_url, onClick: submitChannel }, h(HubIco, { name: 'check', size: 14 }), busy ? '保存中…' : '保存渠道'),
              h('button', { type: 'button', className: 'btn ghost', onClick: () => setChDraft(null) }, '取消')));
        }
        const empty = h('div', { className: 'hb-empty' }, h('div', { className: 'hb-empty-ico' }, h(HubIco, { name: 'server', size: 21 })), h('b', null, '还没有渠道'), h('span', null, '添加一个上游渠道并填入 API Key，就能在模型池里映射模型。'));
        body = h('div', null,
          h('div', { className: 'hb-toolbar' },
            h('div', { className: 'hb-toolbar-note' }, h(HubIco, { name: 'shield', size: 14 }), `${channels.length} 条渠道 · ${enabledChannels} 条启用 · 密钥加密存 apihub，仅显示指纹`),
            h('button', { type: 'button', className: 'btn pri', onClick: () => setChDraft({ name: '', protocol: 'openai-chat', base_url: '', api_key: '', priority: 100, enabled: true, note: '' }) }, h(HubIco, { name: 'plus', size: 14 }), '新增渠道')),
          draftBox,
          channels.length ? h('div', { className: 'hb-table-wrap' }, h('table', null,
            h('thead', null, h('tr', null, h('th', null, '名称'), h('th', null, '协议'), h('th', null, 'Base URL'), h('th', null, '密钥指纹'), h('th', null, '优先级'), h('th', null, '状态'), h('th', { style: { textAlign: 'right' } }, '操作'))),
            h('tbody', null, rows))) : empty);
      } else if (tab === 'models') {
        const rows = models.map((m) => {
          const rgb = hubProtocolRgb(m.channel_protocol);
          return h('tr', { key: m.id },
            h('td', null, h('div', { className: 'hb-cell-main', style: { '--hb-rgb': rgb } },
              h('span', { className: 'hb-cell-ico' }, h(HubIco, { name: 'cube', size: 16 })),
              h('div', { style: { minWidth: 0 } }, h('div', { className: 'hb-cell-name' }, m.display_name || m.model_id), m.display_name ? h('div', { className: 'hb-cell-note' }, `显示名 · #${m.id}`) : null))),
            h('td', null, h('div', { className: 'hb-cell-code', title: m.model_id }, h('code', null, m.model_id))),
            h('td', null, m.channel_name || channels.find((c) => c.id === m.channel_id)?.name || String(m.channel_id ?? '—')),
            h('td', null, h('span', { className: 'hb-pill violet' }, m.channel_protocol || '—')),
            h('td', { title: m.context_len != null ? String(m.context_len) : '', style: { fontVariantNumeric: 'tabular-nums' } }, m.context_len ? formatTokens(m.context_len) : '—'),
            h('td', null, m.enabled ? h('span', { className: 'hb-pill ok' }, h('i', { className: 'hb-dot' }), '可用') : h('span', { className: 'hb-pill' }, h('i', { className: 'hb-dot' }), '停用')),
            h('td', null, h('div', { className: 'hb-row-actions' },
              h('button', { type: 'button', className: 'btn', onClick: () => setMdDraft({ ...m, display_name: m.display_name || '', enabled: m.enabled !== false }) }, h(HubIco, { name: 'edit', size: 13 }), '编辑'),
              h('button', { type: 'button', className: 'btn danger', disabled: busy, onClick: () => act('model-delete', { id: m.id }, '模型已删除') }, h(HubIco, { name: 'trash', size: 13 }), '删除'))));
        });
        let draftBox = null;
        if (mdDraft) {
          draftBox = h('div', { className: 'hb-form' },
            h('div', { className: 'hb-form-head' }, h(HubIco, { name: mdDraft.id ? 'edit' : 'plus', size: 15 }), mdDraft.id ? `编辑模型 #${mdDraft.id}` : '新增模型映射'),
            h('div', { className: 'row' },
              h(HubField, { label: '所属渠道' }, h('select', { value: mdDraft.channel_id, onChange: (e) => setMdDraft({ ...mdDraft, channel_id: e.target.value }) }, channels.map((c) => h('option', { key: c.id, value: c.id }, c.name)))),
              h(HubField, { label: '上游 model_id' }, h('input', { type: 'text', value: mdDraft.model_id, placeholder: '上游接口的模型名', onChange: (e) => setMdDraft({ ...mdDraft, model_id: e.target.value }) })),
              h(HubField, { label: '显示名（留空 = 同 model_id）' }, h('input', { type: 'text', value: mdDraft.display_name, placeholder: '在派塔台里显示的名字', onChange: (e) => setMdDraft({ ...mdDraft, display_name: e.target.value }) })),
              h(HubField, { label: '上下文长度（tokens）' }, h('input', { type: 'number', value: mdDraft.context_len, style: { width: 120, minWidth: 0 }, onChange: (e) => setMdDraft({ ...mdDraft, context_len: e.target.value }) })),
              h('label', { className: 'chk' }, h('input', { type: 'checkbox', checked: mdDraft.enabled !== false, onChange: (e) => setMdDraft({ ...mdDraft, enabled: e.target.checked }) }), '启用'),
              h('div', { className: 'grow' }),
              h('button', { type: 'button', className: 'btn pri', disabled: busy || !mdDraft.channel_id || !mdDraft.model_id, onClick: submitModel }, h(HubIco, { name: 'check', size: 14 }), busy ? '保存中…' : '保存模型'),
              h('button', { type: 'button', className: 'btn ghost', onClick: () => setMdDraft(null) }, '取消')));
        }
        const empty = h('div', { className: 'hb-empty' }, h('div', { className: 'hb-empty-ico' }, h(HubIco, { name: 'cube', size: 21 })), h('b', null, '还没有模型映射'), h('span', null, '先添加渠道，再把上游模型名映射为派塔台可勾选的模型。'));
        body = h('div', null,
          h('div', { className: 'hb-toolbar' },
            h('div', { className: 'hb-toolbar-note' }, h(HubIco, { name: 'layers', size: 14 }), `${models.length} 条模型映射 · ${models.filter((m) => m.enabled).length} 条启用 · 勾选后分配到席位`),
            h('button', { type: 'button', className: 'btn pri', disabled: !channels.length, title: channels.length ? '新增模型映射' : '请先添加渠道', onClick: () => setMdDraft({ channel_id: channels[0]?.id ?? 0, model_id: '', display_name: '', context_len: 0, enabled: true }) }, h(HubIco, { name: 'plus', size: 14 }), '新增模型')),
          draftBox,
          models.length ? h('div', { className: 'hb-table-wrap' }, h('table', null,
            h('thead', null, h('tr', null, h('th', null, '显示名'), h('th', null, '上游 model_id'), h('th', null, '渠道'), h('th', null, '协议'), h('th', null, '上下文'), h('th', null, '状态'), h('th', { style: { textAlign: 'right' } }, '操作'))),
            h('tbody', null, rows))) : empty);
      } else if (tab === 'seats') {
        body = h('div', null,
          h('div', { className: 'hb-panel' },
            h('div', { className: 'hb-panel-head', style: { marginBottom: 0 } },
              h('div', { className: 'hb-panel-ico' }, h(HubIco, { name: 'sliders', size: 19 })),
              h('div', { className: 'grow' },
                h('div', { className: 'hb-panel-title' }, '七席令牌与模型分配'),
                h('div', { className: 'hb-panel-sub' }, '七席各有独立令牌与可用清单；勾选模型、选默认与思维档位后先「保存分配」，再到「同步与记录」点「应用并同步七席」才会写入 apihub 与各家 CLI 配置（写前自动备份）。思维档位来自模型元数据；外部 CLI 直接运行仍用自身配置。')))),
          seats.length ? seats.map((seat) => h(HubSeatEditor, { key: seat.key, seat, models, effortChoices: snap.effortChoices, onSaved: () => load({ quiet: true }) }))
            : h('div', { className: 'hb-empty' }, h('div', { className: 'hb-empty-ico' }, h(HubIco, { name: 'users', size: 21 })), h('b', null, '还没有席位分配数据'), h('span', null, 'apihub 管理接口就绪后会自动载入七个枢纽席位。')),
          h('div', { className: 'hb-seat direct', style: { '--hb-rgb': HUB_SEAT_META.mcode.rgb } },
            h('div', { className: 'hb-seat-head' },
              h(HubSeatLogo, { cli: 'mcode', size: 20 }),
              h('div', { style: { minWidth: 0 } },
                h('div', { className: 'hb-seat-title' }, mcode.label || HUB_SEAT_META.mcode.name),
                h('div', { className: 'hb-seat-desc' }, mcode.note || HUB_SEAT_META.mcode.role)),
              h('div', { className: 'hb-seat-badges' }, h('span', { className: 'hb-pill blue' }, h(HubIco, { name: 'bolt', size: 12 }), '直连 MiniMax 官方'))),
            h('div', { className: 'hb-model-grid' },
              (Array.isArray(mcode.models) && mcode.models.length ? mcode.models : ['由 MiniMax Code 官方管理']).map((name) => h('span', { key: name, className: 'hb-chk', style: { cursor: 'default' } }, h(HubIco, { name: 'cube', size: 13 }), name))),
            h('div', { className: 'hb-seat-desc' }, 'MiniMax Code 不经过模型枢纽，也不使用上面的席位令牌；这里只展示它自己管理的官方模型。')));
      } else {
        let reportBox = null;
        if (applyReport) {
          const rs = Array.isArray(applyReport.seats) ? applyReport.seats : [];
          const sync = Array.isArray(applyReport.sync) ? applyReport.sync : [];
          reportBox = h('div', { className: 'hb-report' },
            h('div', { className: 'hb-report-title' }, h(HubIco, { name: 'check-circle', size: 14 }), '上次同步报告'),
            rs.length || sync.length ? h('div', { className: 'hb-report-grid' },
              rs.map((s) => {
                const name = HUB_SEAT_META[s.seat]?.name ?? s.seat;
                return h('div', { key: `ap-${s.seat}`, className: 'hb-report-row' },
                  h('span', { className: 'ok', style: { display: 'inline-flex', alignItems: 'center', gap: 5 } },
                    h(HubIco, { name: 'check-circle', size: 13 }),
                    `${name} → ${s.agent ?? `win-${s.seat}`} · ${s.tokenCreated ? '新令牌' : '沿用令牌'} · ${s.allowed ?? '—'} 个模型 · 默认 ${s.defaultModel ?? '—'}`));
              }),
              sync.map((s) => {
                const name = HUB_SEAT_META[s.seat]?.name ?? s.seat;
                return h('div', { key: `sync-${s.seat}`, className: 'hb-report-row' },
                  h('span', { className: s.ok ? 'ok' : 'fail', style: { display: 'inline-flex', alignItems: 'center', gap: 5 } },
                    h(HubIco, { name: s.ok ? 'check-circle' : 'alert', size: 13 }),
                    `CLI · ${name}：${s.ok ? '已同步' : `失败${s.error ? ` · ${s.error}` : ''}`}`));
              })) : h('div', { className: 'muted' }, '同步已完成，但上游未返回逐席详情。'));
        }
        const recent = Array.isArray(usage?.recent) ? usage.recent : [];
        let recentBox;
        if (!usageReady) {
          recentBox = h('div', { className: 'hb-empty' }, h('div', { className: 'hb-empty-ico' }, h(HubIco, { name: 'clock', size: 21 })), h('b', null, '最近请求等待管理接口'), h('span', null, gateway.error || admin.error || '恢复后每 8 秒自动刷新。'));
        } else if (!recent.length) {
          recentBox = h('div', { className: 'hb-empty' }, h('div', { className: 'hb-empty-ico' }, h(HubIco, { name: 'clock', size: 21 })), h('b', null, '还没有请求记录'), h('span', null, '从任一枢纽席位发起对话后，这里会显示时间、模型、状态码、耗时与 token。'));
        } else {
          const urows = recent.slice(0, 20).map((r, i) => {
            const meta = hubMetaForAgent(r.agent_name);
            const cls = r.status >= 200 && r.status < 300 ? 'ok' : (r.status >= 300 && r.status < 400 ? 'mid' : 'bad');
            const err = String(r.err_msg || '');
            return h('tr', { key: i },
              h('td', null, h('span', { className: 'hb-recent-time', title: String(r.ts || '') }, hubShortTime(r.ts))),
              h('td', null, h('span', { className: 'hb-recent-seat' }, meta ? h(HubSeatLogo, { cli: meta.key, size: 12 }) : null, meta ? meta.name : (r.agent_name || '—'))),
              h('td', null, h('div', { className: 'hb-cell-code', title: r.model_name || '' }, h('code', null, r.model_name || '—'))),
              h('td', null, h('span', { className: `hb-status-pill ${cls}` }, String(r.status ?? '—'))),
              h('td', { title: `输入 ${r.prompt_tk ?? 0} · 输出 ${r.completion_tk ?? 0}`, style: { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } }, `↑${formatTokens(r.prompt_tk ?? 0)} ↓${formatTokens(r.completion_tk ?? 0)}`),
              h('td', { style: { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } }, hubLatency(r.latency_ms)),
              h('td', { title: err, style: { maxWidth: 210, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: err ? 'var(--ap-bad-soft,#fda4af)' : 'var(--hb-mut)' } }, err ? err.slice(0, 120) : '—'));
          });
          recentBox = h('div', { className: 'hb-table-wrap' }, h('table', null,
            h('thead', null, h('tr', null, h('th', null, '时间'), h('th', null, '席位'), h('th', null, '模型'), h('th', null, '状态'), h('th', null, 'Tokens 输入 / 输出'), h('th', null, '耗时'), h('th', null, '错误信息'))),
            h('tbody', null, urows)));
        }
        body = h('div', null,
          h('div', { className: 'hb-panel' },
            h('div', { className: 'hb-sync-hero' },
              h('div', { className: 'hb-sync-ico' }, h(HubIco, { name: 'sync', size: 23 })),
              h('div', { className: 'grow' },
                h('div', { className: 'hb-sync-title' }, '应用并同步七席'),
                h('div', { className: 'hb-sync-sub' }, '按「席位分配」为七席创建或复用 apihub agent 与令牌，写入可用模型 ACL 和默认模型；再重写各家 CLI 的 router 配置，写前自动备份。MiniMax Code 直连，不会被改动。')),
              h('button', { type: 'button', className: 'btn pri lg', disabled: busy || !seats.length, onClick: applyAll }, h(HubIco, { name: 'sync', size: 15 }), busy ? '同步中…' : '应用并同步七席')),
            reportBox),
          h('div', { className: 'hb-panel' },
            h('div', { className: 'hb-panel-head' },
              h('div', { className: 'hb-panel-ico' }, h(HubIco, { name: 'clock', size: 19 })),
              h('div', { className: 'grow' },
                h('div', { className: 'hb-panel-title' }, '最近请求'),
                h('div', { className: 'hb-panel-sub' }, 'apihub 最近最多 100 条 · 这里显示最近 20 条 · 时间按网关原始记录展示')),
              recent.length ? h('span', { className: 'hb-pill blue' }, h(HubIco, { name: 'activity', size: 12 }), `最近 ${recent.length} 条样本`) : null),
            recentBox));
      }

      return h('div', { className: 'ap-hub' },
        h('style', null, HUB_CSS),
        h('div', { className: 'hb-wrap' },
          hero,
          alerts,
          metrics,
          tabsBar,
          body));
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        // 画在面板之外的东西（侧栏状态点、谁在飞浮标）必须有不随面板消失的样式
        ensureGlobalCss()
        // 右下角的「谁在飞」浮标：跟插件同生命周期（disable 时不留下孤儿节点）。
        // ctx.effect 是 Cordis 内核能力，不是服务；真机上按理都在，这里仍做一层防御，
        // 免得将来某版客户端容器少了它就带崩整个 apply（所有面板一起注册失败）。
        if (typeof ctx.effect === 'function') {
          ctx.effect(() => {
            BUSY_HUD.start()
            return () => BUSY_HUD.stop()
          })
        } else {
          BUSY_HUD.start()
        }
        const entries = [
          { id: 'ai-claude', label: 'Claude', icon: ClaudeIcon, panel: ClaudePanel, updateCli: 'claude' },
          { id: 'ai-codex', label: 'Codex', icon: CodexIcon, panel: CodexPanel, updateCli: 'codex' },
          { id: 'ai-hermes', label: 'Hermes', icon: HermesIcon, panel: HermesPanel, updateCli: 'hermes' },
          { id: 'ai-pi', label: 'Pi', icon: PiIcon, panel: PiPanel, updateCli: 'pi' },
          { id: 'ai-openclaw', label: 'OpenClaw', icon: OpenClawIcon, panel: OpenClawPanel, updateCli: 'openclaw' },
          { id: 'ai-opencode', label: 'OpenCode', icon: OpenCodeIcon, panel: OpenCodePanel, updateCli: 'opencode' },
          { id: 'ai-mcode', label: 'MiniMax Code', icon: McodeIcon, panel: McodePanel, updateCli: 'mcode' },
          { id: 'ai-kimi', label: 'Kimi Code', icon: KimiIcon, panel: KimiPanel, updateCli: 'kimi' },
          { id: 'ai-hub', label: '模型枢纽', icon: HubIcon, panel: HubPanel },
        ];
        for (const entry of entries) {
          ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist', id: entry.id, order: 60, label: entry.label,
          }, entry.icon));
          if (entry.updateCli) {
            // 同 id 的行尾内容：有新版时宿主把它排在标题后面（窄栏显示在图标右上角）。
            const UpgradeTrailingFor = (props) => h(UpgradeTrailing, { ...props, cli: entry.updateCli });
            ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
              name: 'sidebar.panellist.trailing', id: entry.id, order: 60,
            }, UpgradeTrailingFor));
          }
          // `main` is a KEYED slot: the layout resolves a panel by
          // `entry.options.key`, so the id must be passed as `key` — with
          // `id` alone, layout.selectPanel() throws "not registered" on click.
          ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main', key: entry.id, order: 60,
          }, entry.panel));
        }
      },
    };
  },
});
