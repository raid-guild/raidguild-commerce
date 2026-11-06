# Product detail data

The public catalog API reads Shopify's product images (up to 50), featured image, variant images, plain description, and formatted description. Product pages use these fields for the gallery, zoom view, variant image switching, and editorial copy. The local Field Guide PDF keeps its single cover image and plain description.

Catalog listings fetch the first 100 variants for a lightweight preview. `body.variantsTruncated` is true when Shopify has more. Product detail requests follow variant cursors and load up to 1,000 variants before offering a quote; unusually larger products fail explicitly instead of showing an incomplete selector.

The following optional Shopify **product** metafields feed the detail section. Create each definition in Shopify under the `commerce` namespace and enable Storefront API access before adding values. A missing or private metafield is simply omitted from the public response.

| Key | Display label |
| --- | --- |
| `commerce.materials` | Materials |
| `commerce.care` | Care |
| `commerce.sizing` | Sizing |
| `commerce.creator` | Creator |
| `commerce.fulfillment_provider` | Fulfilled by |

Formatted descriptions are sanitized on the server to a small set of text, list, link, and table elements. Only HTTPS, HTTP, and email links survive. The API returns both `description` (plain text) and `descriptionHtml` (safe display markup), so agents and other projects can choose the form they need.

This only uses the existing Storefront catalog read access. Product content must still be entered or synced in Shopify; the API cannot invent missing views, materials, or sizing details. Paid checkout, pricing eligibility, and the published channel remain controlled by the existing preview settings.
