import {
  ApplicationConfig,
  inject,
  importProvidersFrom,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { providePrimeNG } from 'primeng/config';
import { definePreset } from '@primeuix/themes';
import Aura from '@primeuix/themes/aura';
import {
  LucideAngularModule,
  ArrowLeft,
  ArrowLeftRight,
  SlidersHorizontal,
  FunnelPlus,
  FolderTree,
  Check,
  ChevronLeft,
  Lock,
  LockOpen,
  ChevronDown,
  ChevronRight,
  CircleUser,
  UserRound,
  CirclePlus,
  ArrowUpRight,
  LogIn,
  LogOut,
  EllipsisVertical,
  Ellipsis,
  UserPlus,
  Image,
  FolderKanban,
  FolderOpen,
  FolderClock,
  FolderPlus,
  Percent,
  Inbox,
  Rocket,
  Settings,
  SquarePen,
  Tags,
  Heart,
  Globe,
  Phone,
  Mail,
  MapPin,
  Instagram,
  Linkedin,
  Facebook,
  Twitter,
  Youtube,
  LayoutGrid,
  List,
  Search,
  Table,
  FileText,
  Printer,
  Zap,
  CircleCheck,
  CircleCheckBig,
  CircleDashed,
  CircleDollarSign,
  Package,
  PackageOpen,
  BriefcaseBusiness,
  CirclePoundSterling,
  Building2,
  Store,
  Trash2,
  Copy,
  Eye,
  EyeOff,
  EyeClosed,
  Palette,
  PanelTop,
  PanelBottom,
  AlignLeft,
  ListTree,
  Maximize2,
  Minimize2,
  X,
  ListChecks,
  PencilLine,
  Send,
  Paperclip,
  CheckCheck,
  CircleOff,
  Clock,
  Plus,
  Minus,
  ArrowRight,
  Folder,
  Info,
  Ruler,
  Pencil,
  Hash,
  CircleAlert,
  TriangleAlert,
  Upload,
  FileUp,
  Sparkles,
  Car,
  Flower2,
  MessageSquare,
  MessageCirclePlus,
  MessagesSquare,
  Music,
  Spotlight,
  Tv,
  User,
  Users,
  Utensils,
  Calendar,
  Wallet,
  // pV2-MEDIA-01c — gallery tile actions (drag handle + set-as-cover)
  GripVertical,
  Star,
  // pV2-EA-02 — early-access admin (preview link, sort, CSV)
  ExternalLink,
  ChevronUp,
  Download,
  // Category icons used by the DB category seed but previously unregistered —
  // an unresolved <lucide-icon> blanked the category card (and, in a zoneless
  // @for, the cards after it). These complete the 24-icon category set.
  Bug, Camera, CircleHelp, ClipboardPen, FlaskConical, Lightbulb, Monitor,
  PersonStanding, ShoppingBag, Signature, Ticket, Wrench,
  // project Marketplace — quote cart toggle
  ShoppingCart,
  // pV2-WHATSNEW — base-release group icon (Platform & Admin)
  Shield,
  // pV2-STORE-WHATS-HOT-01 / VARIANTS-EDIT-01 — What's Hot tag toggle + variants section
  Flame, Layers, LayersPlus,
  // pV2-STORE-CHILD-ICONS-01 — per-child-type section icons (tier = medal)
  Medal,
  // pV2-STORE-APPROVALS-01 — moderation reject action (red stop sign)
  OctagonX,
  // pV2-STORE-QUICKEDIT-01 — quick-view inline edit (add-photo, options/volume chips)
  ImagePlus, Diamond,
} from 'lucide-angular';

import { routes } from './app.routes';
import { RuntimeConfigService } from './core/runtime-config.service';
import { BrandConfigService } from './core/brand-config.service';
import { AuthService } from './core/auth/auth.service';
import { PageConfigService } from './core/config/page-config.service';

// Bridge the Ballpark brand into PrimeNG's Aura preset. PrimeNG styled mode
// injects its design tokens at runtime, so a CSS `--p-*` override in styles.css
// gets clobbered — the supported bridge is the preset itself. primary.500
// matches `--theme-accent` (#d63384) in styles.css; keep the two in sync.
const BallparkPreset = definePreset(Aura, {
  semantic: {
    primary: {
      50: '#fdeef5',
      100: '#fbd9e9',
      200: '#f5add0',
      300: '#ee82b7',
      400: '#e2589d',
      500: '#d63384',
      600: '#b82a70',
      700: '#97215c',
      800: '#771a49',
      900: '#5b1438',
      950: '#3a0c24',
    },
  },
});

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideHttpClient(),
    // PrimeNG styled-mode + Aura design-token preset. The Ballpark brand is
    // bridged into Aura's tokens once, in styles.css — never per component.
    providePrimeNG({
      theme: {
        preset: BallparkPreset,
        options: { darkModeSelector: false },
      },
    }),
    // Lucide: register only the icons used (WORKING_STANDARDS). Registered at
    // the app level because `.pick()` returns a ModuleWithProviders, which is
    // valid via importProvidersFrom but not inside a standalone component's
    // `imports`. Components import the bare module for the <lucide-icon> directive.
    importProvidersFrom(
      LucideAngularModule.pick({
        // Shell + sandbox
        ChevronLeft, Rocket, Trash2,
        // pV2-04b home: cog, drawer close, launcher tiles, Back link
        Settings, X, FolderPlus, FolderOpen, FolderClock, FolderKanban, Percent, Inbox, Store, CircleUser, UserRound, ArrowLeft,
        // pV2 agent home — circle-plus tile icon + Next-steps card
        CirclePlus, ArrowUpRight,
        // auth buttons — Sign in / Sign out
        LogIn, LogOut,
        // pV2 inbox — header kebab menu
        EllipsisVertical,
        // pV2-INVITE-SUPPLIER-01 — estimate Add line menu (⋯ + Invite a new supplier)
        Ellipsis, UserPlus,
        // pV2 live-project overview hero — cover action
        Image,
        // Profile: section edit lifecycle
        SquarePen, Check, Lock, LockOpen,
        // v2.13a supplier sub-hubs: projects-hub stages + storefront trio
        FileText, Printer, Zap, CircleCheck, Package, PackageOpen, BriefcaseBusiness, CirclePoundSterling, Building2,
        // pV2-MARKET-00 — admin Categories tile
        Tags,
        // pV2-06a — marketplace browse (search box + view toggle)
        Search, LayoutGrid, List, Table,
        // project Marketplace controls cluster (type / filter / view)
        ArrowLeftRight, SlidersHorizontal, FunnelPlus, FolderTree,
        // pV2-06d — favourites + storefront contact
        Heart, Globe, Phone, Mail, MapPin, Instagram, Linkedin, Facebook, Twitter, Youtube,
        // pV2-06-subcats — curation expanders
        ChevronDown, ChevronRight,
        // pV2-CODELISTS-01 — admin Codelists tile + status-pill meta icons
        // (icons referenced by value meta in shared.reference_codelist_values)
        ListChecks, PencilLine, Send, Paperclip, CheckCheck, CircleOff, Clock,
        // pV2-CARDS-01 — card foot CTAs (Add/Added, View supplier) +
        // storefront category-group headers
        Plus, Minus, ArrowRight, Folder,
        // pV2-DIALOGS-01 — inline alert severity icons
        Info, Ruler, Pencil, Hash, CircleAlert, TriangleAlert,
        // pV2-INBOX-01 — supplier per-item actions
        CircleCheckBig, CircleDollarSign, CircleDashed,
        // pV2-PROJECTS-03 — add-project brief page (upload + AI build CTA)
        Upload, FileUp, Sparkles,
        // pV2-PROJECTS-02 — Estimate category-card icons (event categories)
        Car, Flower2, MessageSquare, MessageCirclePlus, MessagesSquare, Music, Spotlight, Tv, User, Utensils,
        // Remaining DB category-seed icons (were unregistered → blank cards)
        Bug, Camera, CircleHelp, ClipboardPen, FlaskConical, Lightbulb, Monitor,
        PersonStanding, ShoppingBag, Signature, Ticket, Wrench,
        // project Marketplace — quote cart toggle
        ShoppingCart,
        // pV2-WHATSNEW — base-release group icon (Platform & Admin)
        Shield,
        // pV2-STORE-WHATS-HOT-01 / VARIANTS-EDIT-01
        Flame, Layers, LayersPlus,
        // pV2-STORE-CHILD-ICONS-01 — per-child-type section icons (tier = medal)
        Medal,
        // pV2-PROJECTS-02 — Estimate summary cards (Date/Location/Duration/Guests/Budget)
        Calendar, Users, Wallet,
        // pV2-MEDIA-01c — gallery tile actions
        GripVertical, Star,
        // pV2-EA-02 — early-access admin
        ExternalLink, ChevronUp, Download,
        // pV2-STORE-01 — owner item-card actions (duplicate / show-hide / trash)
        Copy, Eye, EyeOff, EyeClosed, Palette, PanelTop, PanelBottom, AlignLeft, ListTree, Maximize2, Minimize2,
        // pV2-STORE-APPROVALS-01 — moderation reject action (red stop sign)
        OctagonX,
        // pV2-STORE-QUICKEDIT-01 — quick-view inline edit (add-photo, options/volume chips)
        ImagePlus, Diamond,
      })
    ),
    // Load /runtime-config.json BEFORE the app renders, so no feature ever sees
    // an undefined API URL (self-host: API endpoint is editable post-build).
    // Then load brand config (pV2-01e) — the --bp-* tokens land on :root
    // before the first paint, so there is no FOUC / font flash. Brand load
    // never throws (cosmetic — API down just keeps the styles.css fallbacks).
    // Then hydrate the auth session from the bp_session cookie (pV2-02), so
    // the auth guard sees a settled signal on the very first navigation.
    // Then the page-settings config (pV2-04b) — needs activeOrgType from the
    // session; skips itself for signed-out/orgless users.
    provideAppInitializer(async () => {
      const rc = inject(RuntimeConfigService);
      const brand = inject(BrandConfigService);
      const auth = inject(AuthService);
      const pageConfig = inject(PageConfigService);
      await rc.load();
      // Brand and session are independent — run them CONCURRENTLY (each leg
      // is a remote-DB roundtrip; serial chaining was ~40% of boot time,
      // Liam's "performance on initial login is bad", 2026-06-12). Only
      // page-config truly depends on the session (activeOrgType).
      await Promise.all([brand.load(), auth.loadSession()]);
      await pageConfig.load();
    }),
  ],
};
