/* 移动端底部抽屉：peek / half / full 三档 + 拖拽 + 断点切换。 */
(function (global) {
  'use strict';

  function create(opts) {
    const sidebar = opts.sidebar;
    if (!sidebar) return null;
    const handle = opts.handle;
    const MQ = global.matchMedia('(max-width: 840px)');
    const peers = opts.peers || ['sheet-peek', 'dragging'];
    let stateName = opts.initial || 'half';
    let drag = null;

    function isMobile() { return MQ.matches; }

    function viewportHeight() {
      return (global.visualViewport && global.visualViewport.height) || global.innerHeight;
    }

    function heights() {
      const h = viewportHeight();
      return { peek: 52, half: Math.round(h * 0.48), full: Math.round(h * 0.88) };
    }

    function applyHeight(height, nextState) {
      sidebar.style.height = height + 'px';
      document.documentElement.style.setProperty('--sheet-h', height + 'px');
      if (nextState) {
        stateName = nextState;
        sidebar.classList.toggle('sheet-peek', nextState === 'peek');
      }
    }

    function set(nextState) {
      if (!isMobile()) return;
      const hs = heights();
      applyHeight(hs[nextState] ?? hs.half, nextState);
    }

    function offset() {
      if (!isMobile()) return 0;
      const hs = heights();
      return hs[stateName] ?? hs.half;
    }

    function applyLayout() {
      if (isMobile()) {
        set(stateName);
      } else {
        sidebar.style.height = '';
        sidebar.classList.remove(...peers);
        document.documentElement.style.setProperty('--sheet-h', '0px');
        if (opts.onDesktop) opts.onDesktop();
      }
      if (opts.onLayout) opts.onLayout();
    }

    if (handle) {
      handle.addEventListener('pointerdown', (ev) => {
        if (!isMobile()) return;
        drag = {
          startY: ev.clientY,
          startH: sidebar.getBoundingClientRect().height,
          moved: false,
        };
        sidebar.classList.add('dragging');
        try { handle.setPointerCapture(ev.pointerId); } catch (e) {}
      });
      handle.addEventListener('pointermove', (ev) => {
        if (!drag) return;
        const dy = ev.clientY - drag.startY;
        if (Math.abs(dy) > 4) drag.moved = true;
        const hs = heights();
        const height = Math.min(hs.full, Math.max(hs.peek, drag.startH - dy));
        applyHeight(height);
      });
      const finish = () => {
        if (!drag) return;
        sidebar.classList.remove('dragging');
        const hs = heights();
        const height = sidebar.getBoundingClientRect().height;
        const moved = drag.moved;
        drag = null;
        if (!moved) {
          set(stateName === 'full' ? 'half' : 'full');
          return;
        }
        const target = height < (hs.peek + hs.half) / 2 ? 'peek'
          : height < (hs.half + hs.full) / 2 ? 'half' : 'full';
        set(target);
      };
      handle.addEventListener('pointerup', finish);
      handle.addEventListener('pointercancel', finish);
      handle.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          set(stateName === 'full' ? 'half' : 'full');
        }
      });
    }

    global.addEventListener('resize', () => {
      if (drag) return;
      applyLayout();
    });
    if (MQ.addEventListener) MQ.addEventListener('change', applyLayout);

    return {
      set,
      offset,
      heights,
      applyLayout,
      state: () => stateName,
      isMobile,
    };
  }

  global.TravelSheet = { create };
})(window);
