// The only studio export entry point. No socket message can select a file action.
export function bindExportMenu(menu, perform) {
  let pending = false;
  menu.addEventListener('change', async event => {
    const action = menu.value;
    menu.value = '';
    if (!event.isTrusted || menu.ownerDocument.hidden || pending ||
        !['midi', 'wav', 'stems', 'save_json', 'load_json'].includes(action)) return;
    pending = true;
    menu.disabled = true;
    try {
      await perform(action, 1);
    } finally {
      pending = false;
      menu.disabled = false;
    }
  });
}
