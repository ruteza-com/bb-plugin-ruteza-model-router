// BB 0.51.0 предоставляет react-dom через штатный runtimeSlots.reactDom.
declare module 'react-dom' {
 export function createPortal(children: import('react').ReactNode, container: Element | DocumentFragment, key?: string | null): import('react').ReactPortal;
}
