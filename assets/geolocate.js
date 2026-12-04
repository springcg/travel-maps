/* 地图定位：与攻略地图页一致的“定位我”按钮 + 位置点/精度圈 + 提示。 */
(function () {
  function attach(map, options = {}) {
    const btn = document.querySelector(options.button || '#locateBtn');
    const msg = document.querySelector(options.message || '#geoMsg');
    if (!btn || !map) return null;

    let userMarker = null;
    let userCircle = null;
    let msgTimer = 0;

    function geoMessage(text, isError) {
      if (!msg) return;
      msg.textContent = text;
      msg.className = 'geo-msg' + (isError ? ' error' : '');
      msg.hidden = false;
      clearTimeout(msgTimer);
      msgTimer = setTimeout(() => { msg.hidden = true; }, isError ? 8000 : 3500);
    }

    function setUserLocation(lat, lng, accuracy, label) {
      const latlng = [lat, lng];
      if (accuracy && accuracy > 0) {
        if (!userCircle) {
          userCircle = L.circle(latlng, {
            radius: accuracy, color: '#2f6fed', weight: 1,
            fillColor: '#2f6fed', fillOpacity: 0.12,
          }).addTo(map);
        } else {
          userCircle.setLatLng(latlng);
          userCircle.setRadius(accuracy);
        }
        if (userCircle.bringToBack) userCircle.bringToBack();
      }
      if (!userMarker) {
        userMarker = L.circleMarker(latlng, {
          radius: 8, color: '#fff', weight: 3,
          fillColor: '#2f6fed', fillOpacity: 1,
        }).addTo(map);
        userMarker.bindTooltip('我的位置', { direction: 'top' });
      } else {
        userMarker.setLatLng(latlng);
      }
      if (userMarker.bringToFront) userMarker.bringToFront();
      map.flyTo(latlng, Math.max(map.getZoom(), options.zoom || 15), { duration: 0.6 });
      geoMessage(label || '已定位到当前位置', false);
    }

    function locate() {
      if (btn.disabled) return;
      if (!navigator.geolocation) {
        geoMessage('浏览器不支持定位。', true);
        return;
      }
      if (!window.isSecureContext) {
        geoMessage('当前地址不是 HTTPS / localhost，浏览器不允许定位。请使用 HTTPS 地址。', true);
        return;
      }
      if (options.onLocate) options.onLocate();
      btn.disabled = true;
      btn.textContent = '定位中…';
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setUserLocation(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
          btn.disabled = false;
          btn.textContent = '定位我';
        },
        (err) => {
          geoMessage('定位失败：' + err.message + '。请在浏览器设置里允许位置权限。', true);
          btn.disabled = false;
          btn.textContent = '定位我';
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
      );
    }

    btn.addEventListener('click', locate);

    return { locate, setUserLocation, message: geoMessage };
  }

  window.TravelGeo = { attach };
})();
