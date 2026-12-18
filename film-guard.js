// Kino brauzeri üçün preload (hər frame-də, iframe-lər daxil olmaqla işləyir).
// Məqsəd: sayt "pəncərə arxa fona keçdi" deyə videonu dayandırmasın.
// Saytlara HEÇ BİR API açılmır — yalnız Page Visibility / focus siqnalları neytrallaşdırılır.
'use strict';

const { contextBridge } = require('electron');

try {
  contextBridge.executeInMainWorld({
    func: () => {
      const getter = (obj, prop, value) => {
        try { Object.defineProperty(obj, prop, { configurable: true, enumerable: true, get: () => value }); } catch {}
      };
      // Səhifə həmişə "görünür" və "fokusda" sayılır
      getter(Document.prototype, 'hidden', false);
      getter(Document.prototype, 'webkitHidden', false);
      getter(Document.prototype, 'visibilityState', 'visible');
      getter(Document.prototype, 'webkitVisibilityState', 'visible');
      try {
        Object.defineProperty(Document.prototype, 'hasFocus', { configurable: true, writable: true, value: function hasFocus() { return true; } });
      } catch {}

      // Görünmə/fokus itkisi hadisələri saytın kodlarına çatmasın.
      // Element "blur"-larına (input və s.) toxunmuruq — yalnız pəncərə/sənəd səviyyəsində olanlar.
      const stop = (e) => {
        if (e.target === window || e.target === document) e.stopImmediatePropagation();
      };
      for (const type of ['visibilitychange', 'webkitvisibilitychange', 'blur', 'freeze']) {
        window.addEventListener(type, stop, true);
      }

      // Yüksək DPI ekranda (məs. 250%) Kino pəncərəsi fiziki olaraq ~3800 px enindədir və saytlar (YouTube)
      // 4K video seçir — halbuki partnyora ən çox 1080p gedir. 4K dekodlama RAM/GPU yeyir və pleyer
      // xətalarına səbəb ola bilir. Səhifəyə piksel sıxlığı yalnız ~1920 px enə çatacaq qədər göstərilir.
      try {
        const desc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio') || Object.getOwnPropertyDescriptor(Window.prototype, 'devicePixelRatio');
        const real = desc && desc.get ? () => desc.get.call(window) : null;
        if (real) {
          Object.defineProperty(window, 'devicePixelRatio', {
            configurable: true, enumerable: true,
            get: () => { const r = real(); const cap = Math.max(1, 1920 / Math.max(320, window.innerWidth || 1920)); return r > cap ? cap : r; },
          });
        }
      } catch {}
    },
  });
} catch {
  // Köhnə Electron-da executeInMainWorld yoxdursa, backgroundThrottling:false yenə də kömək edir
}
