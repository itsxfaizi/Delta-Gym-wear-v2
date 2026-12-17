import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FavoriteButton, FavoritesProvider } from "./favorites";

const key = "delta-favorites:v1";
afterEach(() => localStorage.clear());

test("restores by ID even when a title changes and keeps other IDs independent", async () => {
  localStorage.setItem(key, JSON.stringify(["saved", "saved", 1, ""]));
  render(
    <FavoritesProvider>
      <FavoriteButton productId="saved" title="Renamed product" />
      <FavoriteButton productId="different" title="Other product" />
    </FavoritesProvider>,
  );

  const saved = screen.getByRole("button", { name: "Favorite Renamed product" });
  const other = screen.getByRole("button", { name: "Favorite Other product" });
  await waitFor(() => expect(saved).toHaveAttribute("aria-pressed", "true"));
  expect(other).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(other);
  fireEvent.click(saved);
  expect(saved).toHaveAttribute("aria-pressed", "false");
  expect(other).toHaveAttribute("aria-pressed", "true");
  expect(localStorage.getItem(key)).toBe('["different"]');
});

test("recovers from malformed storage", async () => {
  localStorage.setItem(key, "{");
  render(<FavoriteButton productId="new" title="New product" />, { wrapper: FavoritesProvider });
  const button = screen.getByRole("button", { name: "Favorite New product" });
  await waitFor(() => expect(button).toBeEnabled());
  expect(button).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(button);
  expect(localStorage.getItem(key)).toBe('["new"]');
});
