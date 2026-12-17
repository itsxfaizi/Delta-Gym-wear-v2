"use client";

import Image from "next/image";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const STORAGE_KEY = "delta-favorites:v1";
const FavoritesContext = createContext<{
  ids: ReadonlySet<string> | null;
  toggle: (id: string) => void;
} | null>(null);

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<ReadonlySet<string> | null>(null);

  useEffect(() => {
    let stored: unknown;
    try {
      stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
    } catch {
      // Invalid or unavailable storage starts with an empty, usable list.
    }
    const restored = Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [];
    queueMicrotask(() => setIds(new Set(restored)));
  }, []);

  useEffect(() => {
    if (!ids) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
    } catch {
      // Keep the toggle usable for the current visit when storage is denied.
    }
  }, [ids]);

  function toggle(id: string) {
    setIds((current) => {
      if (!current) return current;
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return <FavoritesContext.Provider value={{ ids, toggle }}>{children}</FavoritesContext.Provider>;
}

export function useFavorites() {
  const favorites = useContext(FavoritesContext);
  if (!favorites) throw new Error("FavoritesProvider missing");
  return favorites;
}

export function FavoriteButton({
  productId,
  title,
  variant = "card",
}: {
  productId: string;
  title: string;
  variant?: "card" | "pdp";
}) {
  const favorites = useFavorites();
  const isPressed = favorites.ids?.has(productId) ?? false;

  return (
    <button
      type="button"
      className={variant === "pdp" ? "pdp-favorite" : "product-favorite"}
      aria-label={`Favorite ${title}`}
      aria-pressed={isPressed}
      disabled={favorites.ids === null}
      onClick={() => favorites.toggle(productId)}
    >
      <Image src="/design-reference/assets/icons/catalog-heart.svg" width={24} height={24} alt="" unoptimized />
    </button>
  );
}
