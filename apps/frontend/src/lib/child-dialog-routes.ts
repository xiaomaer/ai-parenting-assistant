import type { Location } from 'react-router';
import { safeReturnTo } from './routes';

export function isChildDialogPath(pathname: string) {
  return /^\/children(?:\/new|\/[^/]+\/edit)$/.test(pathname);
}

export function childDialogBackground(
  location: Location,
): Location | undefined {
  if (!isChildDialogPath(location.pathname)) return undefined;
  const background = (
    location.state as { backgroundLocation?: Location } | null
  )?.backgroundLocation;
  if (
    !background ||
    typeof background.pathname !== 'string' ||
    safeReturnTo(background.pathname) !== background.pathname
  )
    return undefined;
  if (isChildDialogPath(background.pathname)) return undefined;
  return background;
}

export function childDialogNavigation(location: Location) {
  const background = childDialogBackground(location);
  return {
    state: { backgroundLocation: background ?? location },
    replace: !!background,
  };
}
