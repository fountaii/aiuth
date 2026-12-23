const WIDTH = 500;
const HEIGHT = 760;

/**
 * Opens a separate browser window, not a tab, beside the page when there is room.
 * Call it straight from a click. Returns null when the browser blocks it.
 */
export function openProviderWindow(url: string): Window | null {
  const height = Math.min(HEIGHT, screen.availHeight);
  const spare = window.outerWidth - WIDTH;
  const left = Math.round(window.screenX + (spare > 480 ? spare - 16 : Math.max(spare / 2, 0)));
  const top = Math.round(window.screenY + Math.max((window.outerHeight - height) / 2, 0));
  // No "noopener": the browser only lets us close the window at the end if it keeps its opener.
  // So only pass the providers' official addresses, which come from their own command-line tools.
  return window.open(
    url,
    "_blank",
    `popup,width=${WIDTH},height=${height},left=${left},top=${top}`,
  );
}

/** Copies before anything else takes the focus away, which would make the Clipboard API fail. */
function copyNow(value: string) {
  const box = document.createElement("textarea");
  box.value = value;
  box.readOnly = true;
  box.style.cssText = "position:fixed;top:0;opacity:0";
  const focused = document.activeElement;
  document.body.append(box);
  box.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    box.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}

/** Says whether the text really reached the clipboard: browsers may refuse without a recent click. */
export async function copyText(value: string): Promise<boolean> {
  if (copyNow(value)) return true;
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}
