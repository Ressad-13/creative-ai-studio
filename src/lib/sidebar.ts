/**
 * Collapsed state of the desktop sidebar, persisted in localStorage and
 * applied as <html data-sidebar="collapsed"> before first paint (inline
 * script in the root layout), so the layout does not jump on load.
 */
export const SIDEBAR_STORAGE_KEY = "cas.sidebar";

export function sidebarBootScript(): string {
  const key = JSON.stringify(SIDEBAR_STORAGE_KEY);
  return `try{if(localStorage.getItem(${key})==="collapsed")document.documentElement.setAttribute("data-sidebar","collapsed")}catch(e){}`;
}

export function isSidebarCollapsed(root: Pick<Element, "getAttribute">): boolean {
  return root.getAttribute("data-sidebar") === "collapsed";
}

export function setSidebarCollapsed(
  root: Pick<Element, "setAttribute" | "removeAttribute">,
  storage: Pick<Storage, "setItem" | "removeItem"> | null,
  collapsed: boolean,
): void {
  if (collapsed) root.setAttribute("data-sidebar", "collapsed");
  else root.removeAttribute("data-sidebar");
  try {
    if (collapsed) storage?.setItem(SIDEBAR_STORAGE_KEY, "collapsed");
    else storage?.removeItem(SIDEBAR_STORAGE_KEY);
  } catch {
    // Storage unavailable: the state lasts for this page only.
  }
}
