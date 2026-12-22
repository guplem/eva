import { useState, type ReactElement } from "react";
import { api, type Favorite } from "../api/api.ts";
import { useShowError } from "../ui/show-error.ts";
import { fileAddressOf } from "../text/file-paths.ts";
import { Icon } from "../ui/icons.tsx";
import { dayOf } from "./smart-names.ts";
import { shownNameOf } from "./FileName.tsx";

/** Adds the open file or folder to the favorites, or removes it. A filled star marks a favorite. */
export function StarButton({
  path,
  favorites,
  onChange,
}: {
  readonly path: string;
  readonly favorites: readonly Favorite[] | null;
  readonly onChange: (favorites: readonly Favorite[]) => void;
}): ReactElement | null {
  const showError = useShowError();
  const [busy, setBusy] = useState(false);
  if (favorites === null) return null;
  const isFavorite = favorites.some((favorite) => favorite.path === path);
  const toggle = async (): Promise<void> => {
    setBusy(true);
    try {
      onChange(await api.setFavorite(path, !isFavorite));
    } catch (caught) {
      showError(caught);
    } finally {
      setBusy(false);
    }
  };
  const label = isFavorite ? "Remove from favorites" : "Add to favorites";
  return (
    <button
      className={isFavorite ? "files-star icon-button favorite" : "files-star icon-button"}
      aria-label={label}
      aria-pressed={isFavorite}
      data-tooltip={label}
      disabled={busy}
      onClick={() => void toggle()}
    >
      <Icon name="star" />
    </button>
  );
}

/**
 * The favorites, first on the page, so a note that the person opens often is one tap away. A
 * favorite that was moved or deleted stays, with a button to remove it.
 */
export function FavoriteBar({
  favorites,
  openPath,
  smart,
  onChange,
}: {
  readonly favorites: readonly Favorite[] | null;
  readonly openPath: string | null;
  readonly smart: boolean;
  readonly onChange: (favorites: readonly Favorite[]) => void;
}): ReactElement | null {
  const showError = useShowError();
  if (favorites === null || favorites.length === 0) return null;
  const remove = async (path: string): Promise<void> => {
    try {
      onChange(await api.setFavorite(path, false));
    } catch (caught) {
      showError(caught);
    }
  };
  return (
    <nav className="files-favorites" aria-label="Favorites">
      <ul>
        {favorites.map((favorite) => {
          // The date stays, so two dated notes with the same name never look the same.
          const shown = shownNameOf(favorite.name, smart, { title: favorite.title });
          return (
            <li key={favorite.path}>
              {favorite.kind === "missing" ? (
                <span className="files-favorite missing" data-tooltip={favorite.path}>
                  <Icon name="alert" />
                  <span className="files-name">{favorite.name}</span>
                  <span className="files-size">Missing</span>
                  <button
                    className="icon-button"
                    aria-label={`Remove ${favorite.name} from favorites`}
                    onClick={() => void remove(favorite.path)}
                  >
                    <Icon name="x" />
                  </button>
                </span>
              ) : (
                <a
                  className="files-favorite"
                  href={fileAddressOf(favorite.path)}
                  data-tooltip={favorite.path}
                  aria-current={favorite.path === openPath ? "page" : undefined}
                >
                  <Icon name={favorite.kind === "folder" ? "folder" : "file"} />
                  <span className="files-name">{shown.name}</span>
                  {shown.date !== null && <span className="pill files-date">{dayOf(shown.date)}</span>}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
