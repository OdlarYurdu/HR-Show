// Watch Party — Başlanğıc: hər şey yükləndikdən sonra ilk render
'use strict';

// =====================================================================
// Başlanğıc
// =====================================================================
setQuality(null);
renderPreview();
startPreview().catch((e) => console.warn('preview', e));
if (el.nameInput.value) el.joinBtn.focus();
else el.nameInput.focus();

document.addEventListener('visibilitychange', ambientTick);

paintMine();
paintPeer();
renderRecent();
renderLibrary();
renderChatPeer();
