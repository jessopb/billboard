let onPurpose = false;

/** Reloads without asking about unsaved work, once that has been dealt with. */
export function reload(): void {
  onPurpose = true;
  location.reload();
}

/** To the front page after signing out. Going back must not show the slides again. */
export function goHome(): void {
  onPurpose = true;
  location.replace('/');
}

export const isReloading = () => onPurpose;
