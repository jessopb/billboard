let onPurpose = false;

/** Reloads without asking about unsaved work, once that has been dealt with. */
export function reload(): void {
  onPurpose = true;
  location.reload();
}

export const isReloading = () => onPurpose;
