// 桌面与移动端共用同一组控件，切换视图时保留搜索、表单和邮箱状态。
export function initMobileViews({ container, mbList, listCard, tabSent }, switchFolder) {
  const narrow = matchMedia('(max-width: 900px)');
  const generate = document.getElementById('m-tab-generate');
  const historyTab = document.getElementById('m-tab-history');
  let previous = 'generate';

  function show(view) {
    container.dataset.view = view;
    generate.setAttribute('aria-pressed', String(view === 'generate'));
    historyTab.setAttribute('aria-pressed', String(view === 'history'));
    if (view !== 'mail') previous = view;
  }

  function restore() {
    const hash = location.hash.slice(1);
    if ((hash === 'inbox' || hash === 'sent') && !listCard.hidden) {
      show('mail');
      switchFolder(hash === 'sent', true);
    } else {
      show(hash === 'history' ? 'history' : 'generate');
    }
  }

  function openMailbox() {
    if (!narrow.matches || listCard.hidden) return;
    show('mail');
    const sent = tabSent.getAttribute('aria-pressed') === 'true';
    history.pushState({ mfView: 'mail' }, '', sent ? '#sent' : '#inbox');
    window.scrollTo(0, 0);
  }

  function changeTab(view) {
    history.replaceState(null, '', '#' + view);
    show(view);
    window.scrollTo(0, 0);
  }

  generate.onclick = () => changeTab('generate');
  historyTab.onclick = () => changeTab('history');
  document.getElementById('enter-mailbox').onclick = openMailbox;
  document.getElementById('mailbox-back').onclick = () => changeTab(previous);
  mbList.addEventListener('click', event => {
    if (event.target.closest('.mailbox-content')) openMailbox();
  });
  window.addEventListener('hashchange', restore);
  narrow.addEventListener('change', restore);
  restore();
  return restore;
}
