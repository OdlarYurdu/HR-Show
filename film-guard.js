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
    },
  });
} catch {
  // Köhnə Electron-da executeInMainWorld yoxdursa, backgroundThrottling:false yenə də kömək edir
}
