import { render, screen, waitFor } from "@testing-library/react";
import { DEVELOPMENT_SEED_PRODUCTS } from "@/features/catalog/seed";
import { ProductCard } from "./product-card";
import { FavoritesProvider } from "./favorites";

const product = DEVELOPMENT_SEED_PRODUCTS[0];

test("shows the actual discount and strikes the original price", async () => {
  render(<ProductCard product={{ ...product, priceAmount: 476000, compareAtPriceAmount: 595000 }} />, { wrapper: FavoritesProvider });

  expect(screen.getByText("20% OFF")).toBeVisible();
  expect(screen.getByText("PKR 5,950").closest("del")).not.toBeNull();
  expect(screen.getByText("PKR 4,760")).toBeVisible();
  expect(screen.getByRole("link", { name: /20% off/i })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: /favorite/i })).toBeEnabled());
});

test.each([null, 0, 599900, 599899, Number.NaN])("omits promotions without a valid higher original price (%s)", async compareAtPriceAmount => {
  const { container } = render(<ProductCard product={{ ...product, compareAtPriceAmount }} />, { wrapper: FavoritesProvider });

  expect(screen.queryByText(/% off/i)).not.toBeInTheDocument();
  expect(container.querySelector("del")).toBeNull();
  await waitFor(() => expect(screen.getByRole("button", { name: /favorite/i })).toBeEnabled());
});

test("shows an alternate only for a distinct published product image", async () => {
  const { container } = render(
    <ProductCard product={{
      ...product,
      source: "database",
      images: [
        { src: "/front.jpg", alt: "Front" },
        { src: "/front.jpg#duplicate", alt: "Duplicate" },
        { src: "https://picsum.photos/seed/placeholder/500", alt: "Placeholder" },
        { src: "/back.jpg", alt: "Back" },
      ],
    }} />,
    { wrapper: FavoritesProvider },
  );

  const alternate = container.querySelector(".product-image-alternate");
  expect(alternate).toHaveAttribute("src", expect.stringContaining("back.jpg"));
  expect(alternate).toHaveAttribute("alt", "");
  await waitFor(() => expect(screen.getByRole("button", { name: /favorite/i })).toBeEnabled());
});

test("keeps development seed crops out of the alternate view", async () => {
  const { container } = render(<ProductCard product={product} />, { wrapper: FavoritesProvider });
  expect(container.querySelector(".product-image-alternate")).toBeNull();
  await waitFor(() => expect(screen.getByRole("button", { name: /favorite/i })).toBeEnabled());
});
