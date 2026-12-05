import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Images,
  Link2,
  Send,
  XCircle,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Modal,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { AnimatedPressable } from '../../src/components/AnimatedPressable';
import { BrandIcon } from '../../src/components/BrandIcon';
import { GradientButton } from '../../src/components/GradientButton';
import { KeyboardScreen } from '../../src/components/KeyboardScreen';
import { ReportAiContent } from '../../src/components/ReportAiContent';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import {
  CAROUSEL_CAP,
  ItemMediaStrip,
  PostPreview,
  PostTypePicker,
  ProductGridPicker,
  TargetChecklist,
  TemplatePicker,
  toComposeProduct,
} from '../../src/components/social';
import {
  collectionProductsToCarouselItems,
  firstCollectionProductPhotoUrl,
} from '../../src/components/social/collection-carousel';
import { previewTargets } from '../../src/components/social/post-preview';
import type { ComposeMedia, ComposeProduct } from '../../src/components/social/types';
import {
  collectionApi,
  productApi,
  retailerApi,
  showcaseDesignsApi,
  socialApi,
} from '../../src/lib/api';
import type { ShowcaseDesignRow } from '../../src/lib/api/showcase-designs';
import type {
  CreateSocialPostInput,
  PostTemplateInfo,
  SocialAccountInfo,
  SocialLinkType,
  SocialPostComposeType,
  SocialPostTargetResult,
} from '../../src/lib/api/social';
import { showError } from '../../src/lib/errors';
import { useScreenInsets } from '../../src/lib/safe-area';
import { useTheme } from '../../src/lib/theme';
import { WEB_URL } from '../../src/lib/web-url';

interface CollectionSummary {
  id: string;
  title: string;
  slug: string;
  url: string;
  status: string;
  product_count: number;
}

interface DeepIntent {
  productIds: string[];
  collectionId: string | null;
  /** Suits Design deep link (T-6.2): the composer posts the design's
   * watermarked image as an IMAGE post — no product selection. */
  designId: string | null;
  /** T4: a rendered admin design (app/social/design.tsx) — posted as an IMAGE post. */
  designImage: string | null;
  photoId: string | null;
  videoId: string | null;
}

/** A design picked via deep link — the standalone image an IMAGE post fans
 * out (suits-designs.md §2.6). Only ever set by the design_id entry; the
 * composer never lets a retailer reach IMAGE mode on their own (there is no
 * arbitrary-image picker, so the type stays internal to the design flow). */
/** Only https URLs shaped like the server's render output are accepted from a deep link. */
const RENDERED_DESIGN_URL = /^https:\/\/[^\s/]+\/retailers\/[^\s/]+\/designs\/[a-f0-9]+\.jpg$/;

interface DesignPost {
  id: string;
  name: string | null;
  url: string;
}

/** Client-generated uuid for retry dedupe (R-13). crypto.randomUUID isn't
 * guaranteed on Hermes; a random v4-shaped id is enough — the server marker
 * only needs to distinguish retries of the same tap. */
function newClientPostId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// ── Template caption prefill (T-9.6) ─────────────────────────────
// The composer resolves {placeholders} for display only — the API re-resolves
// authoritatively at publish (§11.2). Tokens with no value YET stay as raw
// {tokens} (the server fills them), so tapping a template before picking
// products never bakes an empty name into the post.
const TEMPLATE_TOKEN = /\{(product_name|product_names|price|category|link|store_name|festival)\}/g;

function formatBarePrice(paise: number): string {
  const rupees = paise / 100;
  const isWhole = Number.isInteger(rupees);
  return rupees.toLocaleString('en-IN', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  });
}

function resolveCaptionText(template: string, values: Record<string, string>): string {
  const substituted = template.replace(TEMPLATE_TOKEN, (match, key: string) => {
    const v = values[key] ?? '';
    return v.length > 0 ? v : match;
  });
  return substituted.replace(/ {2,}/g, ' ').trim();
}

const LINK_OPTIONS: { value: SocialLinkType; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'collection', label: 'Collection' },
  { value: 'storefront', label: 'Store page' },
  { value: 'product', label: 'Product page' },
];

export default function CreateSocialPostScreen() {
  const { colors, primaryColor } = useTheme();
  const { insets } = useScreenInsets();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{
    product_id?: string;
    product_ids?: string;
    collection_id?: string;
    design_id?: string;
    design_image?: string;
    photo_id?: string;
    video_id?: string;
  }>();

  // ── Connected accounts ────────────────────────────────────────────
  const { data: accountsData, isLoading: loadingAccounts } = useQuery({
    queryKey: ['social', 'accounts'],
    queryFn: () => socialApi.listAccounts(),
  });
  const accounts = useMemo<SocialAccountInfo[]>(() => {
    return (accountsData as { data: SocialAccountInfo[] } | undefined)?.data ?? [];
  }, [accountsData]);

  // ── Admin post templates (T-9.6) ─────────────────────────────────
  const { data: templatesData } = useQuery({
    queryKey: ['social', 'post-templates'],
    queryFn: () => socialApi.listPostTemplates('POST'),
  });
  const templates = templatesData?.data ?? [];

  // Retailer profile powers {store_name} + the storefront {link} in the
  // template prefill (display only — the API re-resolves at publish).
  const { data: profileData } = useQuery({
    queryKey: ['retailer', 'me'],
    queryFn: () => retailerApi.getMe(),
    staleTime: 60_000,
  });
  const profile = (
    profileData as { data?: { shop_name?: string | null; public_slug?: string | null } } | undefined
  )?.data;

  // ── Composer state ────────────────────────────────────────────────
  const [postType, setPostType] = useState<SocialPostComposeType>('SINGLE_PRODUCT');
  const [templateId, setTemplateId] = useState<string | null>(null);
  // The deep-linked design in IMAGE mode (null = product composer).
  const [designPost, setDesignPost] = useState<DesignPost | null>(null);
  const [selected, setSelected] = useState<ComposeProduct[]>([]);
  const [mediaOverride, setMediaOverride] = useState<Record<string, ComposeMedia>>({});
  const [collectionLink, setCollectionLink] = useState<CollectionSummary | null>(null);
  // COLLECTION_LINK sub-choice: 'link' posts one FB link card; 'carousel'
  // posts the collection's product photos as a real carousel (reusing the
  // CAROUSEL fan-out) with the collection URL appended to the caption.
  const [collectionFormat, setCollectionFormat] = useState<'link' | 'carousel'>('link');
  // RC (versioncode-5-changes.md #4): defaulted to 'none' — most retailers
  // never touched the link toggle, so posts went out with no way back to the
  // shop. 'storefront' always resolves (every retailer has a public_slug),
  // so every post carries a shop link unless the retailer turns it off.
  const [linkType, setLinkType] = useState<SocialLinkType>('storefront');
  const [linkCollection, setLinkCollection] = useState<CollectionSummary | null>(null);
  const [caption, setCaption] = useState('');
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [publishing, setPublishing] = useState(false);
  const [result, setResult] = useState<SocialPostTargetResult[] | null>(null);
  const [suggestingCaption, setSuggestingCaption] = useState(false);
  // AI auto-suggest respects the retailer: never clobbers text they typed or
  // a template they applied (T-6.2, R-9). `captionTouched` flips on the first
  // manual keystroke; `lastAiFill` tracks the previous AI fill so a content
  // change can re-suggest over it (nothing else); `suggestedFor` records the
  // content signature already suggested so the landing fill never re-triggers.
  const captionTouched = useRef(false);
  const lastAiFill = useRef('');
  const [lastAiFillText, setLastAiFillText] = useState(''); // same value, for render
  const suggestedFor = useRef('');
  const captionRef = useRef('');
  useEffect(() => {
    captionRef.current = caption;
  }, [caption]);

  // Content signature that should carry an AI caption (T-6.2 / R-9).
  const suggestSignature = useMemo(
    () =>
      postType === 'IMAGE'
        ? `image:${designPost?.id ?? ''}`
        : postType === 'COLLECTION_LINK'
          ? `collection:${collectionLink?.id ?? ''}`
          : `${postType}:${selected.map((p) => p.id).join(',')}`,
    [postType, selected, collectionLink, designPost],
  );

  const runCaptionSuggest = useCallback(async () => {
    if (suggestingCaption || publishing) return;
    // COLLECTION_LINK still suggests from nothing but the collection id.
    // IMAGE posts caption-suggest with no products (designs have no AI
    // context server-side) — skip and let the server auto-caption.
    if (postType === 'IMAGE') return;
    if (postType !== 'COLLECTION_LINK' && selected.length === 0) return;
    setSuggestingCaption(true);
    try {
      const res = await socialApi.suggestCaption({
        product_ids: postType === 'COLLECTION_LINK' ? [] : selected.map((p) => p.id),
        post_type: postType,
      });
      const d = (res as { data?: { caption?: string; hashtags?: string[] } }).data;
      if (!d?.caption) return;
      // RC-133: the retailer typed while this request was in flight — theirs wins.
      if (captionTouched.current) return;
      const tags = (d.hashtags ?? []).map((h) => (h.startsWith('#') ? h : `#${h}`));
      const text = d.caption + (tags.length > 0 ? `\n\n${tags.join(' ')}` : '');
      lastAiFill.current = text;
      setLastAiFillText(text);
      captionTouched.current = false; // an AI fill is not a manual edit
      setCaption(text);
    } catch {
      // AI suggest is additive — never surface an error in the composer.
    } finally {
      setSuggestingCaption(false);
    }
  }, [postType, selected, suggestingCaption, publishing]);

  // Debounced auto-suggest on content change — only while the retailer has
  // not written their own copy (typed text or an applied template survive).
  useEffect(() => {
    if (!suggestSignature || publishing) return;
    if (captionTouched.current) return;
    if (suggestedFor.current === suggestSignature) return;
    if (captionRef.current.length > 0 && captionRef.current !== lastAiFill.current) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled) return;
      // RC-133: typing does not re-run this effect, so re-check at fire time.
      if (captionTouched.current) return;
      suggestedFor.current = suggestSignature; // never retry the same content
      void runCaptionSuggest();
    }, 900);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [suggestSignature, publishing, runCaptionSuggest]);

  // Deep-link intent, applied once (see prefill effect below).
  const appliedDeepLink = useRef(false);
  const pendingCollectionId = useRef<string | null>(null);
  const intent = useMemo<DeepIntent>(() => {
    const raw = params.product_ids ?? params.product_id;
    return {
      productIds: raw
        ? String(raw)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [],
      collectionId: params.collection_id ?? null,
      designId: params.design_id ?? null,
      designImage: RENDERED_DESIGN_URL.test(params.design_image ?? '')
        ? (params.design_image as string)
        : null,
      photoId: params.photo_id ?? null,
      videoId: params.video_id ?? null,
    };
  }, [params]);

  const collectionsData = useQuery({
    queryKey: ['collections', 'all'],
    queryFn: () => collectionApi.list(),
  });
  const collections: CollectionSummary[] = useMemo(() => {
    const list = (collectionsData.data as { data: unknown[] } | undefined)?.data ?? [];
    return (list as CollectionSummary[]).filter((c) => c.id && c.title);
  }, [collectionsData.data]);

  // Resolve a pending deep-link collection once the list arrives.
  // biome-ignore lint/correctness/useExhaustiveDependencies: postType is the re-run trigger — the prefill effect below sets the pending id AFTER this one runs on mount, and a warm collections cache never changes `collections` (RC-131)
  useEffect(() => {
    if (pendingCollectionId.current && collections.length > 0) {
      const match = collections.find((c) => c.id === pendingCollectionId.current) ?? null;
      pendingCollectionId.current = null;
      if (match) setCollectionLink(match);
    }
  }, [collections, postType]);

  // Collection detail — fetched whenever a collection is chosen: the
  // 'carousel' sub-format feeds the CAROUSEL payload (product_id + primary
  // photo_id per item), and the 'link' sub-format reuses the same data just
  // for a cover photo (RC: link posts previously carried no product data at
  // all, so there was nothing to show a photo from — in the preview or on
  // Facebook).
  const wantCollectionDetail = postType === 'COLLECTION_LINK' && !!collectionLink;
  const collectionLinkId = collectionLink?.id;
  const collectionDetailQuery = useQuery({
    queryKey: ['collection', collectionLinkId, 'social-carousel'],
    queryFn: () => collectionApi.get(collectionLinkId ?? ''),
    enabled: wantCollectionDetail && !!collectionLinkId,
  });
  const collectionDetailProducts = (
    collectionDetailQuery.data as
      | {
          data?: {
            products?: { product?: { id?: string; photos?: { id: string; url?: string }[] } }[];
          };
        }
      | undefined
  )?.data?.products;
  const collectionCarouselItems = useMemo(
    () => collectionProductsToCarouselItems(collectionDetailProducts),
    [collectionDetailProducts],
  );
  // Cover photo for the 'link' sub-format — the Facebook link post and the
  // preview below both show this so what's posted matches what's shown.
  const collectionCoverPhotoUrl = useMemo(
    () => firstCollectionProductPhotoUrl(collectionDetailProducts),
    [collectionDetailProducts],
  );

  // Deep-link prefill — products + forced media for single-product entries,
  // OR the design image for design_id entries (T-6.2).
  useEffect(() => {
    if (appliedDeepLink.current) return;
    if (intent.productIds.length === 0) {
      if (intent.designImage) {
        // Server-rendered admin design: the URL is its own id (a remake is a new post).
        appliedDeepLink.current = true;
        // One-shot deep-link prefill, guarded by appliedDeepLink.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setDesignPost({ id: intent.designImage, name: null, url: intent.designImage });
        setPostType('IMAGE');
        return;
      }
      if (intent.designId) {
        // Design-only entry: lock the composer to IMAGE with the design's
        // watermarked photo. Best-effort — a miss leaves the product composer.
        appliedDeepLink.current = true;
        void (async () => {
          try {
            const list = (
              (await showcaseDesignsApi.listMine()) as { data?: ShowcaseDesignRow[] } | undefined
            )?.data;
            const row = list?.find((d) => d.id === intent.designId);
            if (!row) return;
            setDesignPost({ id: row.id, name: row.name, url: row.image_url });
            setPostType('IMAGE');
          } catch {
            // Best-effort prefill — the retailer can post products instead.
          }
        })();
        return;
      }
      // Collection-only entry (R-8): route to link mode, pick the collection.
      if (intent.collectionId) {
        appliedDeepLink.current = true;
        setPostType('COLLECTION_LINK');
        pendingCollectionId.current = intent.collectionId;
      }
      return;
    }
    appliedDeepLink.current = true;
    let cancelled = false;
    void (async () => {
      try {
        const details = (
          await Promise.all(intent.productIds.map((id) => productApi.get(id).catch(() => null)))
        )
          .map((r) => (r as { data?: unknown } | null)?.data)
          .filter(Boolean) as {
          id: string;
          name: string | null;
          primary_photo_url: string | null;
          price_min: number | null;
          price_max: number | null;
          photos: { id: string; url: string }[];
          videos?: { id: string; public_url: string }[];
        }[];
        if (cancelled || details.length === 0) return;
        const products = details.map((d) => toComposeProduct(d));
        setPostType(products.length > 1 ? 'CAROUSEL' : 'SINGLE_PRODUCT');
        setSelected(products);
        // photo_id / video_id only make sense for a single-product entry.
        if (products.length === 1) {
          const d = details[0];
          if (intent.photoId) {
            const p = d.photos.find((x) => x.id === intent.photoId);
            if (p) setMediaOverride({ [d.id]: { kind: 'photo', photo_id: p.id, url: p.url } });
          } else if (intent.videoId) {
            const v = (d.videos ?? []).find((x) => x.id === intent.videoId);
            if (v) {
              setMediaOverride({
                [d.id]: { kind: 'video', video_id: v.id, url: v.public_url },
              });
            }
          }
        }
      } catch {
        // Prefill is best-effort — the retailer can pick manually.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [intent]);

  // ── Per-product detail (drives media defaults + the media strips) ──
  const detailQueries = useQueries({
    queries: selected.map((p) => ({
      queryKey: ['product', p.id],
      queryFn: () => productApi.get(p.id),
    })),
  });
  const detailById = useMemo(() => {
    type Detail = {
      photos: { id: string; url: string; is_primary: boolean; is_video?: boolean }[];
      videos?: { id: string; public_url: string; is_main: boolean }[];
      category?: string | null;
    };
    const map = new Map<string, Detail>();
    detailQueries.forEach((q, i) => {
      const d = (q.data as { data?: Detail } | undefined)?.data;
      if (d) map.set(selected[i].id, d);
    });
    return map;
  }, [detailQueries, selected]);

  // Default target set: all connected accounts, chosen once.
  const initializedTargets = useRef(false);
  useEffect(() => {
    if (initializedTargets.current || accounts.length === 0) return;
    initializedTargets.current = true;
    setTargetIds(accounts.map((a) => a.id));
  }, [accounts]);

  const postTypeCtx = useCallback(
    (next: SocialPostComposeType) => {
      setPostType(next);
      if (next === 'COLLECTION_LINK') {
        // Default to the link card — media-less, so IG (which can't post a
        // bare link) is dropped. The Format toggle re-adds IG for 'carousel'.
        setSelected([]);
        setMediaOverride({});
        setDesignPost(null);
        setCollectionFormat('link');
        setTargetIds((cur) => {
          const ig = new Set(accounts.filter((a) => a.platform === 'INSTAGRAM').map((a) => a.id));
          const kept = cur.filter((id) => !ig.has(id));
          return kept.length === 0
            ? accounts.filter((a) => a.platform === 'FACEBOOK').map((a) => a.id)
            : kept;
        });
      } else {
        if (next === 'CAROUSEL') {
          // Mixed media banned — drop videos, force photo defaults.
          setMediaOverride({});
          setSelected((cur) => cur.slice(0, CAROUSEL_CAP));
        } else {
          setSelected((cur) => cur.slice(0, 1));
        }
        // Leaving the design flow returns the retailer to the product
        // composer — the design photo must not linger in IMAGE state.
        if (next !== 'IMAGE') setDesignPost(null);
        // A per-product link stops making sense outside a single-product post
        // (CAROUSEL/IMAGE) — fall back to the always-valid storefront link
        // rather than dropping the shop link entirely.
        if (linkType === 'product' && next !== 'SINGLE_PRODUCT') setLinkType('storefront');
      }
    },
    [accounts, linkType],
  );

  // Switching the collection format juggles IG targets: a photo carousel is
  // fine on Instagram, a bare link card is not.
  const changeCollectionFormat = useCallback(
    (fmt: 'link' | 'carousel') => {
      setCollectionFormat(fmt);
      if (fmt === 'carousel') {
        setTargetIds((cur) => (cur.length === 0 ? accounts.map((a) => a.id) : cur));
      } else {
        setTargetIds((cur) => {
          const ig = new Set(accounts.filter((a) => a.platform === 'INSTAGRAM').map((a) => a.id));
          const kept = cur.filter((id) => !ig.has(id));
          return kept.length === 0
            ? accounts.filter((a) => a.platform === 'FACEBOOK').map((a) => a.id)
            : kept;
        });
      }
    },
    [accounts],
  );

  const targetDisabledReason = useCallback(
    (account: SocialAccountInfo) =>
      postType === 'COLLECTION_LINK' &&
      collectionFormat === 'link' &&
      account.platform === 'INSTAGRAM'
        ? "Instagram can't post a link without photos — switch Format to Photo carousel for Instagram."
        : null,
    [postType, collectionFormat],
  );

  const toggleProduct = useCallback(
    (p: ComposeProduct) => {
      setSelected((cur) => {
        const idx = cur.findIndex((x) => x.id === p.id);
        if (idx >= 0) return cur.filter((x) => x.id !== p.id);
        const cap = postType === 'SINGLE_PRODUCT' ? 1 : CAROUSEL_CAP;
        if (postType === 'SINGLE_PRODUCT' && cur.length >= 1) return [p]; // replace
        const next = [...cur, p];
        return next.length > cap ? next.slice(0, cap) : next;
      });
    },
    [postType],
  );

  // Resolve the media a product will use: explicit tap wins, else the
  // default (main Ken Burns video for single posts, else primary photo).
  const resolveMedia = useCallback(
    (productId: string): ComposeMedia | null => {
      const override = mediaOverride[productId];
      if (override) return override;
      const detail = detailById.get(productId);
      if (!detail) return null;
      if (postType !== 'CAROUSEL') {
        const mainVideo = detail.videos?.find((v) => v.is_main) ?? detail.videos?.[0];
        if (mainVideo?.public_url) {
          return { kind: 'video', video_id: mainVideo.id, url: mainVideo.public_url };
        }
      }
      const photo =
        detail.photos.find((p) => p.is_primary && !p.is_video) ??
        detail.photos.find((p) => !p.is_video);
      return photo ? { kind: 'photo', photo_id: photo.id, url: photo.url } : null;
    },
    [detailById, mediaOverride, postType],
  );

  const items = useMemo(() => {
    if (postType === 'COLLECTION_LINK' || postType === 'IMAGE') return [];
    return selected
      .map((p) => ({ product: p, media: resolveMedia(p.id) }))
      .filter((x): x is { product: ComposeProduct; media: ComposeMedia } => !!x.media);
  }, [postType, selected, resolveMedia]);

  // Media the preview renders. IMAGE mode shows the design's own photo — the
  // one the fan-out actually posts (products contribute nothing here).
  const previewMedia = useMemo<ComposeMedia[]>(() => {
    if (postType === 'IMAGE') {
      return designPost ? [{ kind: 'photo', url: designPost.url }] : [];
    }
    if (postType === 'COLLECTION_LINK') {
      if (collectionFormat !== 'carousel') {
        return collectionCoverPhotoUrl ? [{ kind: 'photo', url: collectionCoverPhotoUrl }] : [];
      }
      // Carousel format has no `items` (they come from the collection detail) —
      // show the same first-photo-per-product set the payload will publish.
      const ids = new Set(collectionCarouselItems.map((i) => i.product_id));
      return (collectionDetailProducts ?? [])
        .filter((r) => r.product?.id && ids.has(r.product.id) && r.product.photos?.[0]?.url)
        .map((r) => ({ kind: 'photo' as const, url: r.product?.photos?.[0]?.url ?? '' }));
    }
    return items.map((x) =>
      x.media.kind === 'video'
        ? { ...x.media, poster_url: x.product.primary_photo_url ?? undefined }
        : x.media,
    );
  }, [
    postType,
    designPost,
    items,
    collectionFormat,
    collectionCoverPhotoUrl,
    collectionCarouselItems,
    collectionDetailProducts,
  ]);

  // ── Validation (T-4.7) ────────────────────────────────────────────
  const problems = useMemo(() => {
    const list: string[] = [];
    if (postType === 'IMAGE') {
      // The design photo is the whole post — nothing product-like to gate on.
      if (!designPost) list.push('The design photo is still loading — hang on.');
    } else if (postType === 'COLLECTION_LINK') {
      if (!collectionLink) {
        list.push('Choose a collection to share.');
      } else if (collectionFormat === 'carousel') {
        if (collectionDetailQuery.isLoading) {
          list.push('Loading the collection…');
        } else if (collectionCarouselItems.length < 2) {
          list.push('This collection needs at least 2 products with photos for a carousel.');
        }
      }
    } else {
      if (postType === 'SINGLE_PRODUCT') {
        if (selected.length !== 1) list.push('Choose exactly one product.');
      } else if (selected.length < 2) {
        list.push('Choose at least 2 products for a carousel.');
      }
      if (selected.length > 0) {
        const missing = selected.filter((p) => !resolveMedia(p.id));
        if (missing.length > 0) {
          list.push(
            `Every product needs media — add photos to: ${missing
              .map((p) => p.name ?? 'one product')
              .slice(0, 2)
              .join(', ')}${missing.length > 2 ? '…' : ''}`,
          );
        }
      }
    }
    if (targetIds.length === 0) list.push('Select at least one account to post to.');
    return list;
  }, [
    postType,
    designPost,
    collectionLink,
    collectionFormat,
    collectionDetailQuery.isLoading,
    collectionCarouselItems,
    selected,
    targetIds,
    resolveMedia,
  ]);

  // ── Link label for preview (client-side only — the API resolves the
  //    authoritative URL per R-11) ───────────────────────────────────
  const linkLabel = useMemo(() => {
    // A design post is sent without a link.
    if (postType === 'IMAGE') return '';
    if (postType === 'COLLECTION_LINK') return collectionLink?.title ?? '';
    if (linkType === 'collection') return linkCollection?.title ?? '';
    if (linkType === 'storefront') return 'Your store page';
    if (linkType === 'product') return selected[0]?.name ? `Product: ${selected[0].name}` : '';
    return '';
  }, [postType, collectionLink, linkType, linkCollection, selected]);

  // The URL the server appends to the caption. A product link stays null: the
  // server picks which collection it goes through, so the app can't know it.
  const previewLinkUrl = useMemo(() => {
    if (postType === 'IMAGE') return null;
    if (postType === 'COLLECTION_LINK') {
      return collectionFormat === 'carousel' ? (collectionLink?.url ?? null) : null;
    }
    if (linkType === 'collection') return linkCollection?.url ?? null;
    if (linkType === 'storefront' && profile?.public_slug) {
      return `${WEB_URL}/${profile.public_slug}`;
    }
    return null;
  }, [postType, collectionFormat, collectionLink, linkType, linkCollection, profile]);

  // ── Template caption prefill (T-9.6) ──────────────────────────────
  // Values resolved client-side for display; unresolved tokens stay raw and
  // the API fills them in authoritatively before fan-out (§11.2).
  const templateValues = useMemo(() => {
    const first = selected[0];
    const names = selected.map((p) => p.name?.trim()).filter((n): n is string => Boolean(n));
    const link =
      postType === 'COLLECTION_LINK' && collectionLink
        ? collectionLink.url
        : linkType === 'collection' && linkCollection
          ? linkCollection.url
          : linkType === 'storefront' && profile?.public_slug
            ? `${WEB_URL}/${profile.public_slug}`
            : '';
    return {
      product_name: first?.name?.trim() ?? '',
      product_names: names.join(', '),
      price: first?.price_min != null ? formatBarePrice(first.price_min) : '',
      category: (first ? detailById.get(first.id)?.category : undefined)?.trim() ?? '',
      link,
      store_name: profile?.shop_name ?? '',
      festival: '',
    };
  }, [selected, detailById, postType, collectionLink, linkType, linkCollection, profile]);

  const applyTemplate = useCallback(
    (t: PostTemplateInfo | null) => {
      setTemplateId(t?.id ?? null);
      if (!t) return;
      // A template can hint a post type — apply its side effects (IG removal
      // for link-only, caps, video drops) before the caption lands.
      if (t.post_type && t.post_type !== postType) postTypeCtx(t.post_type);
      const body = resolveCaptionText(t.caption_template, templateValues);
      setCaption(body + (t.hashtags.length > 0 ? `\n\n${t.hashtags.join(' ')}` : ''));
    },
    [postType, postTypeCtx, templateValues],
  );

  // ── Idempotency across retries (R-13, finding 2 §12) ─────────────
  // One client_post_id per LOGICAL publish. The ref keeps the id minted for
  // the current payload signature; we reuse it when the retailer taps
  // Publish again on an unchanged post, and mint a fresh id only when the
  // signature changed (a genuinely different post) or the previous attempt
  // reached a DEFINITIVE outcome (rows came back — result sheet shown / an
  // all-failed 400 with rows) so the id is spent. A transient failure
  // (network/timeout/5xx, no rows) must NOT clear the id — the retry has to
  // dedupe against the in-flight-or-landed first attempt, or a timeout that
  // actually published gets double-posted.
  const publishAttemptRef = useRef<{ signature: string; clientPostId: string } | null>(null);

  const payloadSignature = useMemo(() => {
    const itemSig = items
      .map(({ product, media }) =>
        media.kind === 'photo'
          ? `${product.id}:${media.photo_id}`
          : `${product.id}:v${media.video_id}`,
      )
      .join(',');
    return [
      postType,
      // IMAGE posts key on the design id — a different design is a new post.
      postType === 'IMAGE' ? (designPost?.id ?? '') : '',
      // Targets compared as a set — checkbox order is not part of the post.
      [...targetIds]
        .sort()
        .join('|'),
      itemSig,
      linkType,
      linkType === 'collection' ? (linkCollection?.id ?? '') : '',
      postType === 'COLLECTION_LINK' ? (collectionLink?.id ?? '') : '',
      postType === 'COLLECTION_LINK' ? collectionFormat : '',
      postType === 'COLLECTION_LINK' && collectionFormat === 'carousel'
        ? collectionCarouselItems.map((i) => i.photo_id).join(',')
        : '',
      linkType === 'product' && selected.length === 1 ? selected[0].id : '',
      caption.trim(),
      templateId ?? '',
    ].join('\u0001');
  }, [
    postType,
    designPost,
    targetIds,
    items,
    linkType,
    linkCollection,
    collectionLink,
    collectionFormat,
    collectionCarouselItems,
    caption,
    selected,
    templateId,
  ]);

  // ── Publish (T-4.8) ───────────────────────────────────────────────
  const buildPayload = useCallback(
    (clientPostId: string): CreateSocialPostInput => {
      if (postType === 'IMAGE') {
        // A standalone design image — item carries image_url only; the server
        // records post_type IMAGE with an honest empty product_ids array.
        return {
          client_post_id: clientPostId,
          post_type: 'IMAGE',
          targets: targetIds,
          items: designPost ? [{ image_url: designPost.url }] : [],
          caption: caption.trim() || undefined,
          template_id: templateId ?? undefined,
        };
      }
      if (postType === 'COLLECTION_LINK') {
        // Photo carousel: reuse the CAROUSEL fan-out with the collection's own
        // products; link_type 'collection' makes the server append the
        // collection URL to the caption.
        if (collectionFormat === 'carousel') {
          return {
            client_post_id: clientPostId,
            post_type: 'CAROUSEL',
            targets: targetIds,
            items: collectionCarouselItems,
            collection_id: collectionLink?.id,
            link_type: 'collection',
            caption: caption.trim() || undefined,
            template_id: templateId ?? undefined,
          };
        }
        return {
          client_post_id: clientPostId,
          post_type: 'COLLECTION_LINK',
          targets: targetIds,
          items: [],
          collection_id: collectionLink?.id,
          link_type: 'collection',
          caption: caption.trim() || undefined,
          template_id: templateId ?? undefined,
        };
      }
      return {
        client_post_id: clientPostId,
        post_type: postType,
        targets: targetIds,
        items: items.map(({ product, media }) =>
          media.kind === 'photo'
            ? { product_id: product.id, photo_id: media.photo_id }
            : { product_id: product.id, video_id: media.video_id },
        ),
        ...(linkType === 'collection' && linkCollection
          ? { collection_id: linkCollection.id }
          : {}),
        link_type: linkType,
        ...(linkType === 'product' && selected.length === 1
          ? { link_product_id: selected[0].id }
          : {}),
        caption: caption.trim() || undefined,
        template_id: templateId ?? undefined,
      };
    },
    [
      postType,
      designPost,
      targetIds,
      items,
      linkType,
      linkCollection,
      collectionLink,
      collectionFormat,
      collectionCarouselItems,
      caption,
      selected,
      templateId,
    ],
  );

  const handlePublish = async () => {
    if (problems.length > 0 || publishing) return;
    const signature = payloadSignature;
    const prev = publishAttemptRef.current;
    let clientPostId: string;
    if (prev && prev.signature === signature) {
      // Same logical publish as the last tap and no definitive outcome yet
      // (ref would have been cleared) — reuse the id so a retry dedupes
      // server-side against the in-flight-or-landed first attempt.
      clientPostId = prev.clientPostId;
    } else {
      // First tap on this content, the composition changed, or the previous
      // attempt reached a definitive outcome — mint fresh.
      clientPostId = newClientPostId();
      publishAttemptRef.current = { signature, clientPostId };
    }
    setPublishing(true);
    const payload = buildPayload(clientPostId);
    let definitiveOutcome = false;
    try {
      const res = await socialApi.createPost(payload);
      const results =
        (res as { data?: { results?: SocialPostTargetResult[] } }).data?.results ?? [];
      // Rows came back (posted or recorded per-target failure) — the id is
      // spent; the next Publish tap starts a genuinely new post. An EMPTY
      // results array is the mid-flight dedupe replay (a twin still writing)
      // — no rows yet, so keep the id for the retry instead of re-minting.
      if (results.length > 0) definitiveOutcome = true;
      setResult(results);
      // Refresh each target's post history so the new rows show immediately.
      for (const id of payload.targets) {
        void queryClient.invalidateQueries({ queryKey: ['social', 'posts', id] });
      }
    } catch (err) {
      // All-targets-failed publishes return 400 PUBLISH_FAILED with the
      // per-target rows attached (T-7.2) — show them in the result sheet so
      // the retailer sees WHY each account failed, not a generic alert.
      const results = (err as { results?: unknown[] | null } | null)?.results;
      if (Array.isArray(results) && results.length > 0) {
        definitiveOutcome = true;
        setResult(results as SocialPostTargetResult[]);
      } else {
        // Transient failure (network/timeout/5xx) with NO rows — keep the id
        // in the ref so a retry dedupes against the possibly-landed attempt.
        showError(err, 'Could not publish the post. Try again.');
      }
    } finally {
      if (definitiveOutcome) publishAttemptRef.current = null;
      setPublishing(false);
    }
  };

  const previewTargetList = useMemo(
    () => previewTargets(accounts, targetIds),
    [accounts, targetIds],
  );

  const sectionTitle = (step: string, title: string, hint?: string) => (
    <View className="flex-row items-center mb-2 mt-5 px-1">
      <Text className="text-[11px] font-semibold text-ink-600 bg-ink-600/10 rounded-full w-5 h-5 text-center leading-5 mr-2 overflow-hidden">
        {step}
      </Text>
      <Text className="text-sm font-semibold text-sand-900">{title}</Text>
      {hint ? <Text className="text-[11px] text-sand-400 ml-2 flex-1">{hint}</Text> : null}
    </View>
  );

  const accountById = (id: string) => accounts.find((a) => a.id === id);

  return (
    <KeyboardScreen className="flex-1 bg-ink-50">
      {/* Header */}
      <ScreenHeader title="Create post" subtitle="One post → every connected account" />

      {loadingAccounts ? (
        <ActivityIndicator color={primaryColor} className="py-16" />
      ) : accounts.length === 0 ? (
        <View className="flex-1 px-6 items-center justify-center">
          <View className="w-16 h-16 rounded-2xl bg-sand-100 items-center justify-center mb-4">
            <ShareIcon />
          </View>
          <Text className="text-base font-semibold text-sand-900 mb-1.5 text-center">
            No social accounts connected
          </Text>
          <Text className="text-xs text-sand-400 text-center mb-6 leading-5">
            Connect a Facebook Page or Instagram account first, then come back here to create posts.
          </Text>
          <GradientButton
            variant="web"
            label="Connect in Settings"
            onPress={() => router.push('/settings/social')}
          />
        </View>
      ) : (
        <>
          <ScrollView
            className="flex-1 px-4"
            contentContainerStyle={{ paddingBottom: insets.bottom + 130 }}
            keyboardShouldPersistTaps="handled"
          >
            {templates.length > 0 && postType !== 'IMAGE' ? (
              <>
                {sectionTitle('0', 'Templates', 'Start from a ready-made caption')}
                <TemplatePicker
                  templates={templates}
                  selectedId={templateId}
                  onSelect={applyTemplate}
                  colors={colors}
                />
              </>
            ) : null}

            {postType !== 'IMAGE' ? (
              <>
                {sectionTitle('1', 'Post type', 'Change anytime — your picks adapt')}
                <PostTypePicker value={postType} onChange={postTypeCtx} />
              </>
            ) : null}

            {postType === 'IMAGE' ? (
              // Suits Design share (T-6.2) — the watermarked photo IS the post.
              // No type picker, no product grid, no link card: the retailer
              // just writes a caption and picks the accounts.
              <>
                {sectionTitle('2', 'Design')}
                <View className="bg-white rounded-2xl border border-sand-100 overflow-hidden">
                  {designPost ? (
                    <>
                      <View className="bg-sand-50 border-b border-sand-100">
                        <Image
                          source={{ uri: designPost.url }}
                          className="w-full aspect-[3/4]"
                          resizeMode="cover"
                        />
                      </View>
                      <View className="px-4 py-3">
                        <Text className="text-sm font-semibold text-sand-900" numberOfLines={1}>
                          {designPost.name || 'Design'}
                        </Text>
                        <Text className="text-[11px] text-sand-400 mt-0.5">
                          This watermarked photo will be shared as a standalone post.
                        </Text>
                      </View>
                    </>
                  ) : (
                    <Text className="text-xs text-sand-400 p-5 text-center">
                      Loading the design…
                    </Text>
                  )}
                </View>
              </>
            ) : postType === 'COLLECTION_LINK' ? (
              <>
                {sectionTitle('2', 'Collection to share')}
                <View className="bg-white rounded-2xl border border-sand-100 overflow-hidden">
                  {collections.length === 0 ? (
                    <Text className="text-xs text-sand-400 p-5 text-center">
                      No collections yet — create one from the Collections tab first.
                    </Text>
                  ) : (
                    collections.map((c, i) => {
                      const active = collectionLink?.id === c.id;
                      return (
                        <AnimatedPressable
                          key={c.id}
                          onPress={() => setCollectionLink(c)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          className={`flex-row items-center px-4 py-3.5 ${i > 0 ? 'border-t border-sand-100' : ''} ${
                            active ? 'bg-ink-600/5' : ''
                          }`}
                        >
                          <View className="w-8 h-8 rounded-xl bg-sand-100 items-center justify-center mr-3">
                            <Link2 size={15} color={colors.sand[600]} />
                          </View>
                          <View className="flex-1">
                            <Text className="text-sm font-semibold text-sand-900" numberOfLines={1}>
                              {c.title}
                            </Text>
                            <Text className="text-[11px] text-sand-400">
                              {c.product_count} {c.product_count === 1 ? 'product' : 'products'}
                            </Text>
                          </View>
                          <View
                            className={`w-5 h-5 rounded-full border-2 items-center justify-center ${
                              active ? 'border-ink-600' : 'border-sand-300'
                            }`}
                          >
                            {active ? (
                              <View className="w-2.5 h-2.5 rounded-full bg-ink-600" />
                            ) : null}
                          </View>
                        </AnimatedPressable>
                      );
                    })
                  )}
                </View>

                {collectionLink ? (
                  <>
                    {sectionTitle('3', 'Format', 'How this collection posts')}
                    <View className="flex-row gap-2">
                      {[
                        {
                          value: 'link' as const,
                          label: 'Link card',
                          hint: 'One preview card — Facebook only',
                        },
                        {
                          value: 'carousel' as const,
                          label: 'Photo carousel',
                          hint: 'Swipeable product photos — FB + Instagram',
                        },
                      ].map((opt) => {
                        const active = collectionFormat === opt.value;
                        return (
                          <AnimatedPressable
                            key={opt.value}
                            onPress={() => changeCollectionFormat(opt.value)}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            className={`flex-1 rounded-2xl border p-3 ${
                              active ? 'bg-ink-600 border-ink-600' : 'bg-white border-sand-200'
                            }`}
                          >
                            <Text
                              className={`text-xs font-semibold ${active ? 'text-white' : 'text-sand-800'}`}
                            >
                              {opt.label}
                            </Text>
                            <Text
                              className={`text-[11px] mt-0.5 ${active ? 'text-white/70' : 'text-sand-400'}`}
                            >
                              {opt.hint}
                            </Text>
                          </AnimatedPressable>
                        );
                      })}
                    </View>
                    {collectionFormat === 'carousel' && !collectionDetailQuery.isLoading ? (
                      <Text className="text-[11px] text-sand-400 mt-1.5 px-1">
                        {collectionCarouselItems.length > 0
                          ? `${collectionCarouselItems.length} product ${
                              collectionCarouselItems.length === 1 ? 'photo' : 'photos'
                            } will be posted (max ${CAROUSEL_CAP}).`
                          : 'No products with photos in this collection yet.'}
                      </Text>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : (
              <>
                {sectionTitle(
                  '2',
                  postType === 'CAROUSEL' ? 'Products (2–10)' : 'Product',
                  selected.length > 0
                    ? `${selected.length}/${postType === 'CAROUSEL' ? CAROUSEL_CAP : 1} picked`
                    : undefined,
                )}
                <ProductGridPicker
                  maxItems={postType === 'CAROUSEL' ? CAROUSEL_CAP : 1}
                  selected={selected}
                  onToggle={toggleProduct}
                  selectedOrder={(id) => {
                    const idx = selected.findIndex((s) => s.id === id);
                    return idx >= 0 ? idx : null;
                  }}
                />

                {items.length > 0 ? (
                  <>
                    {sectionTitle(
                      '3',
                      'Media per product',
                      postType === 'CAROUSEL' ? 'Photos only for carousels' : 'Photo or video',
                    )}
                    <View className="gap-4">
                      {items.map(({ product, media }) => (
                        <View
                          key={product.id}
                          className="bg-white rounded-2xl border border-sand-100 p-4"
                        >
                          <ItemMediaStrip
                            product={product}
                            selection={media}
                            allowVideos={postType !== 'CAROUSEL'}
                            onSelect={(m) =>
                              setMediaOverride((cur) => ({ ...cur, [product.id]: m }))
                            }
                          />
                        </View>
                      ))}
                    </View>
                  </>
                ) : null}

                {sectionTitle('4', 'Link', 'Optional — shows a card under the post')}
                <View className="flex-row flex-wrap gap-2 mb-2">
                  {LINK_OPTIONS.map((opt) => {
                    const disabled = opt.value === 'product' && selected.length !== 1;
                    const active = linkType === opt.value;
                    return (
                      <AnimatedPressable
                        key={opt.value}
                        onPress={() => {
                          if (disabled) return;
                          setLinkType(opt.value);
                          if (opt.value !== 'collection') setLinkCollection(null);
                        }}
                        disabled={disabled}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active, disabled }}
                        className={`rounded-full border px-3.5 py-2 ${
                          active
                            ? 'bg-ink-600 border-ink-600'
                            : disabled
                              ? 'bg-sand-50 border-sand-100 opacity-50'
                              : 'bg-white border-sand-200'
                        }`}
                      >
                        <Text
                          className={`text-xs font-semibold ${active ? 'text-white' : 'text-sand-600'}`}
                        >
                          {opt.label}
                        </Text>
                      </AnimatedPressable>
                    );
                  })}
                </View>
                {linkType === 'collection' ? (
                  <View className="bg-white rounded-2xl border border-sand-100 overflow-hidden">
                    {collections.length === 0 ? (
                      <Text className="text-xs text-sand-400 p-4 text-center">
                        No collections yet
                      </Text>
                    ) : (
                      collections.map((c, i) => {
                        const active = linkCollection?.id === c.id;
                        return (
                          <AnimatedPressable
                            key={c.id}
                            onPress={() => setLinkCollection(c)}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            className={`flex-row items-center px-4 py-3 ${i > 0 ? 'border-t border-sand-100' : ''}`}
                          >
                            <Text
                              className="text-xs font-semibold text-sand-800 flex-1"
                              numberOfLines={1}
                            >
                              {c.title}
                            </Text>
                            {active ? <CheckCircle2 size={16} color={colors.ink[600]} /> : null}
                          </AnimatedPressable>
                        );
                      })
                    )}
                  </View>
                ) : null}
              </>
            )}

            {sectionTitle(
              postType === 'COLLECTION_LINK' ? '4' : postType === 'IMAGE' ? '3' : '5',
              'Caption',
            )}
            <View className="bg-white rounded-2xl border border-sand-100 p-3.5">
              <TextInput
                value={caption}
                onChangeText={(t) => {
                  captionTouched.current = true;
                  setCaption(t);
                }}
                multiline
                className="text-sm text-sand-900 min-h-[80px] leading-5"
                placeholderTextColor={colors.sand[400]}
                placeholder="What's new? Tell your customers… (leave blank for an auto-filled caption)"
                maxLength={2200}
                accessibilityLabel="Post caption"
              />
              <View className="flex-row items-center justify-between mt-1">
                {suggestingCaption ? (
                  <Text className="text-[11px] text-heliotrope-500">Writing with AI…</Text>
                ) : (
                  <Text className="text-[11px] text-sand-400">
                    {lastAiFillText === caption && caption.length > 0
                      ? 'AI suggestion — edit freely'
                      : caption.length === 0
                        ? 'Empty caption = auto-filled at publish'
                        : 'Your caption — no auto-fill at publish'}
                  </Text>
                )}
                <Text className="text-[11px] text-sand-400">{caption.length}/2200</Text>
              </View>
              {lastAiFillText === caption && caption.length > 0 && (
                <ReportAiContent feature="AI caption" />
              )}
            </View>

            {sectionTitle(
              postType === 'COLLECTION_LINK' ? '5' : postType === 'IMAGE' ? '4' : '6',
              'Post to',
              `${targetIds.length} selected`,
            )}
            <TargetChecklist
              accounts={accounts}
              selected={targetIds}
              onToggle={(id) =>
                setTargetIds((cur) =>
                  cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
                )
              }
              disabledReason={targetDisabledReason}
            />

            {sectionTitle(
              postType === 'COLLECTION_LINK' ? '6' : postType === 'IMAGE' ? '5' : '7',
              'Preview',
            )}
            <PostPreview
              targets={previewTargetList}
              postType={postType}
              media={previewMedia}
              caption={caption}
              linkLabel={linkLabel}
              linkUrl={previewLinkUrl}
            />
            <Text className="text-[11px] text-sand-400 text-center mt-3 px-6 leading-4">
              Preview is approximate — Kanchuki builds the final post and link server-side before
              publishing.
            </Text>
          </ScrollView>

          {/* Footer CTA */}
          <View
            className="absolute bottom-0 left-0 right-0 bg-white border-t border-sand-100 px-4 pt-3"
            style={{ paddingBottom: Math.max(insets.bottom, 12) }}
          >
            {problems.length > 0 ? (
              <View className="flex-row items-start gap-1.5 mb-2">
                <AlertCircle size={13} color={colors.rust[600]} className="mt-0.5" />
                <Text className="text-[11px] text-rust-700 flex-1 leading-4">{problems[0]}</Text>
              </View>
            ) : null}
            <GradientButton
              variant="web"
              label={publishing ? 'Publishing…' : 'Publish now'}
              onPress={() => void handlePublish()}
              disabled={problems.length > 0}
              loading={publishing}
              icon={<Send size={16} color="#fff" />}
            />
          </View>
        </>
      )}

      {/* Post-publish summary (R-4) */}
      {result ? (
        <ResultSheet
          results={result}
          accountName={(id) => accountById(id)?.account_name ?? 'Account'}
          // All-failed (error) keeps the composer open so the retailer can
          // fix and retry; a real publish closes back to where they came from.
          onDone={() =>
            result.every((r) => r.status !== 'FAILED') ? router.back() : setResult(null)
          }
        />
      ) : null}
    </KeyboardScreen>
  );
}

function ShareIcon() {
  return <Images size={28} color="#0a0a0a" opacity={0.5} />;
}

function ResultSheet({
  results,
  accountName,
  onDone,
}: {
  results: SocialPostTargetResult[];
  accountName: (id: string) => string;
  onDone: () => void;
}) {
  const { colors } = useTheme();
  const { insets } = useScreenInsets();
  // A PROCESSING Reel is on its way (F-034 T2b) — it counts as sent.
  const posted = results.filter((r) => r.status !== 'FAILED').length;
  const nothingPosted = posted === 0;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onDone}>
      <View className="flex-1 bg-black/50 justify-end">
        <View
          className="bg-white rounded-t-3xl w-full p-5"
          style={{ paddingBottom: Math.max(insets.bottom, 16) }}
        >
          <Text className="text-lg font-semibold text-sand-900 mb-1">
            {nothingPosted
              ? 'Could not post'
              : posted === results.length
                ? 'Posted'
                : 'Post finished'}
          </Text>
          <Text className="text-xs text-sand-500 mb-4">
            {nothingPosted
              ? 'None of the accounts got the post. Check each reason below, then fix and publish again.'
              : `${posted}/${results.length} accounts got the post — partial success is normal and nothing is rolled back.`}
          </Text>
          <ScrollView className="max-h-[45%]">
            {results.map((r) => {
              const isIg = r.platform === 'INSTAGRAM';
              return (
                <View
                  key={r.social_account_id}
                  className="flex-row items-center bg-sand-50 rounded-2xl px-4 py-3 mb-2"
                >
                  <View className="mr-3">
                    <BrandIcon brand={isIg ? 'instagram' : 'facebook'} size={36} />
                  </View>
                  <View className="flex-1">
                    <Text className="text-sm font-semibold text-sand-900" numberOfLines={1}>
                      {accountName(r.social_account_id)}
                    </Text>
                    {r.status === 'PROCESSING' ? (
                      <Text className="text-[11px] text-sand-600" numberOfLines={2}>
                        Posting… Instagram is still processing the video. It will show in post
                        history.
                      </Text>
                    ) : r.status === 'POSTED' ? (
                      r.external_post_url ? (
                        <AnimatedPressable
                          className="border border-lavender-200 rounded-lg px-3 min-h-[36px] items-center justify-center"
                          onPress={() => {
                            if (r.external_post_url) void Linking.openURL(r.external_post_url);
                          }}
                          hitSlop={6}
                          accessibilityRole="button"
                        >
                          <Text className="text-[11px] font-semibold text-ink-700 underline">
                            View post ↗
                          </Text>
                        </AnimatedPressable>
                      ) : (
                        <Text className="text-[11px] text-turmeric-700 font-semibold">Posted</Text>
                      )
                    ) : (
                      <Text className="text-[11px] text-rust-600" numberOfLines={2}>
                        {r.error_message ?? 'Failed to publish'}
                      </Text>
                    )}
                  </View>
                  {r.status === 'PROCESSING' ? (
                    <Clock size={18} color={colors.sand[500]} />
                  ) : r.status === 'POSTED' ? (
                    <CheckCircle2 size={18} color="#22c55e" />
                  ) : (
                    <XCircle size={18} color={colors.rust[500]} />
                  )}
                </View>
              );
            })}
          </ScrollView>
          <GradientButton variant="web" label="Done" onPress={onDone} style={{ marginTop: 12 }} />
        </View>
      </View>
    </Modal>
  );
}
