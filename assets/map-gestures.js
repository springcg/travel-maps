/* 与单张攻略地图一致的手势：双指平移/缩放，触控板双指平移，Ctrl/⌘ + 滚轮缩放。 */
(function () {
  const IS_MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  function attach(map) {
    if (!map) return;
    const container = map.getContainer();
    let gesture = null;

    ['gesturestart', 'gesturechange', 'gestureend'].forEach((type) => {
      container.addEventListener(type, (ev) => ev.preventDefault(), { passive: false });
    });

    const measure = (touches) => {
      const a = touches[0];
      const b = touches[1];
      return {
        dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        mid: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 },
      };
    };

    container.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 2) return;
      const { dist, mid } = measure(e.touches);
      gesture = { mode: null, startDist: dist, startZoom: map.getZoom(), lastMid: mid };
      map.dragging.disable();
    }, { passive: true });

    container.addEventListener('touchmove', (e) => {
      if (!gesture || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const { dist, mid } = measure(e.touches);
      const scale = dist / gesture.startDist;

      // 手机双指只做缩放：两指同向滑动很罕见，不要抢成平移。
      if (IS_MOBILE) {
        const zoom = gesture.startZoom + Math.log2(scale);
        const pin = map.containerPointToLatLng(L.point(mid.x, mid.y));
        map.setZoomAround(pin, zoom, { animate: false });
        return;
      }

      if (!gesture.mode) {
        const moved = Math.hypot(mid.x - gesture.lastMid.x, mid.y - gesture.lastMid.y);
        if (Math.abs(scale - 1) > 0.18) gesture.mode = 'zoom';
        else if (moved > 8) gesture.mode = 'pan';
        else return;
      }

      if (gesture.mode === 'pan') {
        map.panBy([gesture.lastMid.x - mid.x, gesture.lastMid.y - mid.y], { animate: false });
      } else {
        const zoom = gesture.startZoom + Math.log2(scale);
        const pin = map.containerPointToLatLng(L.point(mid.x, mid.y));
        map.setZoomAround(pin, zoom, { animate: false });
      }
      gesture.lastMid = mid;
    }, { passive: false });

    const finish = (e) => {
      if (!gesture) return;
      if (!e.touches || e.touches.length < 2) {
        gesture = null;
        map.dragging.enable();
      }
    };
    container.addEventListener('touchend', finish);
    container.addEventListener('touchcancel', finish);

    let gestureZoom = null;
    container.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      if (ev.ctrlKey || ev.metaKey) {
        const pin = map.mouseEventToLatLng(ev);
        map.setZoomAround(pin, map.getZoom() - ev.deltaY * 0.02, { animate: false });
        return;
      }
      map.panBy([ev.deltaX, ev.deltaY], { animate: false });
    }, { passive: false });

    container.addEventListener('gesturestart', (ev) => {
      if (IS_MOBILE) return;
      ev.preventDefault();
      gestureZoom = map.getZoom();
    }, { passive: false });
    container.addEventListener('gesturechange', (ev) => {
      if (IS_MOBILE) return;
      ev.preventDefault();
      if (gestureZoom == null) return;
      map.setZoomAround(map.getCenter(), gestureZoom + Math.log2(ev.scale), { animate: false });
    }, { passive: false });
    container.addEventListener('gestureend', (ev) => {
      if (IS_MOBILE) return;
      ev.preventDefault();
      gestureZoom = null;
    }, { passive: false });
  }

  window.TravelMapGestures = { attach };
})();
