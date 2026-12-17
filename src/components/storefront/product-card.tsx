import Image from "next/image";
import Link from "next/link";
import type { CatalogProduct } from "@/features/catalog/types";
import { formatMoney } from "@/features/catalog/money";
import { FavoriteButton } from "./favorites";

/** First grid row is eager so the catalog's LCP image is not deferred. */
const EAGER_CARD_COUNT = 3;
const CARD_IMAGE_SIZES = "(max-width: 31rem) 92vw, (max-width: 48rem) 46vw, (max-width: 64rem) 36vw, 28vw";
const importedPlaceholder = /^https:\/\/(?:picsum\.photos|fastly\.picsum\.photos)(?:\/|$)/i;

export function ProductCard({ product, index = 0 }: { product: CatalogProduct; index?: number }) {
  const image = product.images[0];
  const alternate = product.source === "database" && image?.src
    ? product.images.slice(1).find(({ src }) =>
        src && !importedPlaceholder.test(src) && src.split("#")[0] !== image.src.split("#")[0],
      )
    : undefined;
  const price = formatMoney(product.priceAmount, product.currency);
  const compareAt = product.compareAtPriceAmount;
  const originalPrice = compareAt !== null && Number.isSafeInteger(compareAt) && Number.isSafeInteger(product.priceAmount)
    && product.priceAmount >= 0 && compareAt > product.priceAmount ? compareAt : null;
  const percentOff = originalPrice === null ? 0 : Math.floor(((originalPrice - product.priceAmount) * 100) / originalPrice);
  // The seed disclaimer belongs only to development seed content, never to a
  // real published product's alt text.
  const seedNote = product.source === "development-seed" ? " — development seed image" : "";

  return (
    <article className="product-card">
      <Link href={`/products/${product.handle}`} className="product-image-link" aria-label={`${product.title}, ${price}${percentOff > 0 ? `, ${percentOff}% off` : ""}`}>
        {image?.src ? (
          <Image
            src={image.src}
            alt={`${image.alt || product.title}${seedNote}`}
            fill
            sizes={CARD_IMAGE_SIZES}
            loading={index < EAGER_CARD_COUNT ? "eager" : "lazy"}
          />
        ) : (
          <span className="product-image-placeholder" aria-hidden="true" />
        )}
        {alternate ? <Image className="product-image-alternate" src={alternate.src} alt="" aria-hidden="true" fill sizes={CARD_IMAGE_SIZES} /> : null}
        {percentOff > 0 ? <span className="product-discount" aria-hidden="true">{percentOff}% OFF</span> : null}
      </Link>
      <FavoriteButton productId={product.id} title={product.title} />
      <div className="product-card-info">
        <h2><Link href={`/products/${product.handle}`}>{product.title}</Link></h2>
        <p className="product-card-prices">
          {originalPrice !== null ? (
            <><del><span className="sr-only">Original price: </span>{formatMoney(originalPrice, product.currency)}</del><span className="sr-only">Current price: </span></>
          ) : null}
          <strong>{price}</strong>
        </p>
      </div>
    </article>
  );
}
