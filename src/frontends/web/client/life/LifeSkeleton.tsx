/** The skeletons of a Life page: its list, and the page of one entity. */
import type { ReactElement } from "react";
import { Icon } from "../ui/icons.tsx";
import { lifePages } from "./life-pages.ts";
import type { LifeKind } from "../../../../shared/life-kinds.ts";
import { Skeleton, copies, Text, Ghost } from "../ui/skeleton-parts.tsx";
import { FactsSkeleton } from "../ui/Loading.tsx";

const lifeCardWidths = ["62%", "48%", "70%", "54%"];

/**
 * The list of a Life page (#911): the search, the filter and a grid of cards. The grid copies
 * the real one, so the cards keep their place.
 */
export function LifeListSkeleton({ kind, label }: { readonly kind: LifeKind; readonly label?: string }): ReactElement {
  const page = lifePages[kind];
  const marked = kind === "people" || kind === "pets";
  return (
    <Skeleton label={label} className="life-skeleton">
      <div className="life-tools" {...copies(".life-tools", "left top right")}>
        <label className="search-field life-search skeleton-ghost">
          <Icon name="search" />
          <input disabled placeholder={page.searchLabel} />
        </label>
        {page.filters.length > 0 && (
          <div className="segmented skeleton-ghost">
            {page.filters.map((filter) => (
              <button key={filter.id} disabled>
                {filter.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="life-group">
        <ul className={kind === "periods" ? "life-grid rows" : "life-grid"} {...copies(".life-grid", "left top right")}>
          {lifeCardWidths.map((width, index) => (
            <li key={width}>
              <span className="card life-card" {...(index === 0 ? copies(".life-card", "left top right") : {})}>
                <span className="life-card-head">
                  {marked && <span className="project-mark life-mark skeleton-block" />}
                  <span className="life-card-name">
                    <b className="life-card-title">
                      <Text width={width} />
                    </b>
                  </span>
                </span>
                <Text width={lifeCardWidths[(index + 2) % lifeCardWidths.length] ?? "50%"} />
                <Text width="36%" />
              </span>
            </li>
          ))}
        </ul>
      </div>
    </Skeleton>
  );
}

/**
 * The header of an entity page, as `LifeView.tsx` draws it: a person and a pet have a mark, an item
 * has its status pill, and an item, a pet and a period have a sub line. So the title does not move.
 */
function LifeEntityHeaderSkeleton({ kind }: { readonly kind: LifeKind }): ReactElement {
  const { title } = lifePages[kind];
  return (
    <div className="main-header life-entity-header" {...copies(".life-entity-header", "left top right")}>
      <button className="back-named skeleton-ghost" disabled>
        <Icon name="back" />
        {title}
      </button>
      {(kind === "people" || kind === "pets") && <span className="project-mark life-mark skeleton-block" />}
      <div className="header-text">
        <div className="header-title">
          <h1 {...copies(".life-entity-header h1", "left")}>
            <Text width="160px" />
          </h1>
          {kind === "inventory" && <Ghost className="pill life-pill">In use</Ghost>}
        </div>
        {(kind === "inventory" || kind === "pets" || kind === "periods") && (
          <div className="sub">
            <Text width="80px" />
          </div>
        )}
      </div>
    </div>
  );
}

/** A Life page before its list or its entity comes: the header, then the list or the facts of the entity. */
export function LifePageSkeleton({
  kind,
  entity,
}: {
  readonly kind: LifeKind;
  readonly entity: boolean;
}): ReactElement {
  const { title } = lifePages[kind];
  return (
    <div className="main life-view">
      {entity ? (
        <LifeEntityHeaderSkeleton kind={kind} />
      ) : (
        <div className="main-header" {...copies(".life-view .main-header", "left top right")}>
          <div className="header-text">
            <h1>{title}</h1>
            <div className="sub">
              <Text width="120px" />
            </div>
          </div>
        </div>
      )}
      {entity ? (
        <div className="life-page life-entity">
          <section className="card project-facts life-facts">
            <FactsSkeleton rows={4} />
          </section>
        </div>
      ) : (
        <div className="life-page">
          <LifeListSkeleton kind={kind} />
        </div>
      )}
    </div>
  );
}
