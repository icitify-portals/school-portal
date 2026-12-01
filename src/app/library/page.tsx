"use client";

import React, { useState, useEffect, useMemo } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
} from "@/components/ui/dialog";
import {
    Search,
    Sparkles,
    BookOpen,
    FileText,
    Video,
    Headphones,
    Book,
    Database,
    Globe,
    Bookmark,
    BookmarkCheck,
    ExternalLink,
    Download,
    Filter,
    FolderOpen,
    Trash2,
    Copy,
    Loader2,
    CheckCircle2,
    Clock,
    GraduationCap,
    StickyNote,
    Layers,
} from "lucide-react";
import { searchLibraryBento } from "@/actions/library";
import {
    searchELibraryAction,
    getMyResearchBookmarksAction,
    saveResearchBookmarkAction,
    updateResearchBookmarkAction,
    deleteResearchBookmarkAction,
} from "@/actions/elibrary";
import type {
    ELibraryResource,
    ELibraryResourceType,
    ELibrarySource,
} from "@/services/ELibraryService";
import { toast } from "sonner";
import LibraryChatBot from "@/components/library/LibraryChatBot";
import CitationGenerator from "@/components/library/CitationGenerator";
import LiveShelfMap from "@/components/library/LiveShelfMap";

const FSS_TOPIC_PRESETS = [
    { label: "Statistics & Probability", query: "statistical inference probability distribution" },
    { label: "AI & Data Science", query: "machine learning data science python" },
    { label: "Computer Science", query: "computer science algorithms database systems" },
    { label: "Networking & Cloud", query: "cloud computing network security" },
    { label: "Business Admin", query: "business administration strategic management" },
    { label: "Accountancy & Finance", query: "financial accounting auditing corporate finance" },
    { label: "Econometrics", query: "econometrics time series regression analysis" },
    { label: "Research Methods", query: "research methodology quantitative analysis" },
];

const SOURCE_BADGE_COLORS: Record<string, string> = {
    openalex: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    arxiv: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    doaj: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    openlibrary: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    crossref: "bg-violet-500/15 text-violet-300 border-violet-500/30",
    gutendex: "bg-teal-500/15 text-teal-300 border-teal-500/30",
    core: "bg-orange-500/15 text-orange-300 border-orange-500/30",
    semantic_scholar: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
    google_books: "bg-blue-500/15 text-blue-300 border-blue-500/30",
    serpapi: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
};

export default function ELibraryResearchHub() {
    const [activeTab, setActiveTab] = useState<"global" | "shelf" | "campus">("global");

    // Global Real-Time E-Library State
    const [globalQuery, setGlobalQuery] = useState("");
    const [typeFilter, setTypeFilter] = useState<"all" | ELibraryResourceType>("all");
    const [sourceFilter, setSourceFilter] = useState<"all" | ELibrarySource>("all");
    const [openAccessOnly, setOpenAccessOnly] = useState(false);
    const [yearFrom, setYearFrom] = useState<string>("");
    const [sortBy, setSortBy] = useState<"relevance" | "citations" | "newest">("relevance");
    const [globalResults, setGlobalResults] = useState<ELibraryResource[]>([]);
    const [providerStats, setProviderStats] = useState<any[]>([]);
    const [isGlobalSearching, setIsGlobalSearching] = useState(false);
    const [hasSearchedOnce, setHasSearchedOnce] = useState(false);
    const [wasCached, setWasCached] = useState(false);

    // Detail Modal & Bookmark Modal State
    const [detailResource, setDetailResource] = useState<ELibraryResource | null>(null);
    const [bookmarkModalResource, setBookmarkModalResource] = useState<ELibraryResource | null>(null);
    const [bookmarkFolder, setBookmarkFolder] = useState("General Research");
    const [bookmarkNotes, setBookmarkNotes] = useState("");
    const [savingBookmark, setSavingBookmark] = useState(false);

    // My Research Shelf State
    const [bookmarks, setBookmarks] = useState<any[]>([]);
    const [loadingBookmarks, setLoadingBookmarks] = useState(false);
    const [selectedFolder, setSelectedFolder] = useState<string>("ALL");
    const [editingBookmark, setEditingBookmark] = useState<any | null>(null);

    // Campus Local OPAC State (preserved from original /library)
    const [localQuery, setLocalQuery] = useState("");
    const [debouncedLocalQuery, setDebouncedLocalQuery] = useState("");
    const [localDept, setLocalDept] = useState<string>("");
    const [physicalBooks, setPhysicalBooks] = useState<any[]>([]);
    const [digitalAssets, setDigitalAssets] = useState<any[]>([]);
    const [isLocalSearching, setIsLocalSearching] = useState(false);
    const [selectedShelf, setSelectedShelf] = useState<string | null>(null);
    const [selectedTitle, setSelectedTitle] = useState("");
    const [mapOpen, setMapOpen] = useState(false);

    const savedExternalIds = useMemo(
        () => new Set(bookmarks.map((b) => `${b.source}:${b.externalId}`)),
        [bookmarks]
    );

    const folders = useMemo(() => {
        const set = new Set<string>(["General Research", "Final Year Project"]);
        bookmarks.forEach((b) => {
            if (b.folderName) set.add(b.folderName);
        });
        return Array.from(set);
    }, [bookmarks]);

    const filteredBookmarks = useMemo(() => {
        if (selectedFolder === "ALL") return bookmarks;
        return bookmarks.filter((b) => (b.folderName || "General Research") === selectedFolder);
    }, [bookmarks, selectedFolder]);

    useEffect(() => {
        loadBookmarks();
    }, []);

    async function loadBookmarks() {
        setLoadingBookmarks(true);
        const res = await getMyResearchBookmarksAction();
        if (res.success) {
            setBookmarks(res.data || []);
        }
        setLoadingBookmarks(false);
    }

    async function runGlobalSearch(
        overrideQuery?: string,
        overrides?: {
            type?: "all" | ELibraryResourceType;
            source?: "all" | ELibrarySource;
            oa?: boolean;
            yr?: string;
            sort?: "relevance" | "citations" | "newest";
        }
    ) {
        const q = (overrideQuery !== undefined ? overrideQuery : globalQuery).trim();
        if (!q) {
            toast.info("Enter a research topic, title, author, or DOI to search.");
            return;
        }
        setGlobalQuery(q);
        setIsGlobalSearching(true);
        setHasSearchedOnce(true);

        const res = await searchELibraryAction({
            query: q,
            type: overrides?.type ?? typeFilter,
            source: overrides?.source ?? sourceFilter,
            openAccessOnly: overrides?.oa ?? openAccessOnly,
            yearFrom: (overrides?.yr ?? yearFrom) ? parseInt(overrides?.yr ?? yearFrom) : null,
            sortBy: overrides?.sort ?? sortBy,
            limitPerSource: 8,
        });

        setIsGlobalSearching(false);
        if (res.success && res.data) {
            setGlobalResults(res.data.results || []);
            setProviderStats(res.data.providerStats || []);
            setWasCached(Boolean(res.data.cached));
        } else {
            toast.error(res.error || "Failed to query live e-library providers.");
        }
    }

    async function handleSaveBookmark() {
        if (!bookmarkModalResource) return;
        setSavingBookmark(true);
        const res = await saveResearchBookmarkAction(
            bookmarkModalResource,
            bookmarkFolder,
            bookmarkNotes
        );
        setSavingBookmark(false);
        if (res.success) {
            toast.success(res.updated ? "Research bookmark updated!" : "Saved to My Research Shelf!");
            setBookmarkModalResource(null);
            setBookmarkNotes("");
            await loadBookmarks();
        } else {
            toast.error(res.error || "Could not save bookmark.");
        }
    }

    async function handleUpdateBookmark() {
        if (!editingBookmark) return;
        const res = await updateResearchBookmarkAction(
            editingBookmark.id,
            editingBookmark.folderName,
            editingBookmark.notes || ""
        );
        if (res.success) {
            toast.success("Bookmark notes updated.");
            setEditingBookmark(null);
            await loadBookmarks();
        } else {
            toast.error(res.error || "Failed to update.");
        }
    }

    async function handleDeleteBookmark(id: number) {
        const res = await deleteResearchBookmarkAction(id);
        if (res.success) {
            toast.success("Removed from Research Shelf.");
            setBookmarks((prev) => prev.filter((b) => b.id !== id));
        } else {
            toast.error(res.error || "Failed to delete.");
        }
    }

    function exportFolderBibliography(format: "apa" | "bibtex") {
        if (filteredBookmarks.length === 0) {
            toast.info("No saved resources in this folder to export.");
            return;
        }
        const lines = filteredBookmarks.map((b, idx) => {
            const yr = b.publicationYear || "n.d.";
            const auth = b.authors || "Unknown Author";
            const pub = b.publisher || "Independent";
            const doiUrl = b.doi ? `https://doi.org/${b.doi}` : b.externalUrl || b.pdfUrl || "";
            if (format === "apa") {
                return `${idx + 1}. ${auth} (${yr}). ${b.title}. ${pub}.${doiUrl ? ` ${doiUrl}` : ""}`;
            }
            const key = `${String(auth).split(" ")[0].toLowerCase().replace(/[^a-z0-9]/g, "") || "ref"}${yr}_${idx + 1}`;
            return `@article{${key},\n  author = {${auth}},\n  title = {${b.title}},\n  year = {${yr}},\n  journal = {${pub}}${b.doi ? `,\n  doi = {${b.doi}}` : ""}\n}`;
        });
        navigator.clipboard.writeText(lines.join("\n\n"));
        toast.success(`Copied ${filteredBookmarks.length} ${format.toUpperCase()} references to clipboard!`);
    }

    // Local OPAC search debounce
    useEffect(() => {
        const handler = setTimeout(() => setDebouncedLocalQuery(localQuery), 300);
        return () => clearTimeout(handler);
    }, [localQuery]);

    useEffect(() => {
        if (activeTab !== "campus") return;
        const performLocalSearch = async () => {
            setIsLocalSearching(true);
            try {
                const results = await searchLibraryBento(debouncedLocalQuery, { category: localDept });
                setPhysicalBooks(results.physicalHits || []);
                setDigitalAssets(results.digitalHits || []);
            } catch {
                toast.error("Failed to fetch campus library resources.");
            } finally {
                setIsLocalSearching(false);
            }
        };
        performLocalSearch();
    }, [debouncedLocalQuery, localDept, activeTab]);

    const getFormatIcon = (format: string | undefined) => {
        switch (format) {
            case "pdf":
            case "epub":
                return <FileText className="h-4 w-4" />;
            case "mp4":
            case "video":
                return <Video className="h-4 w-4" />;
            case "mp3":
            case "audiobook":
                return <Headphones className="h-4 w-4" />;
            default:
                return <Database className="h-4 w-4" />;
        }
    };

    return (
        <div className="min-h-screen bg-slate-950 text-white">
            {/* Top Navigation Header */}
            <div className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur sticky top-0 z-20">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-600 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-500/20">
                            <GraduationCap className="w-6 h-6 text-white" />
                        </div>
                        <div>
                            <h1 className="text-xl font-black tracking-tight flex items-center gap-2">
                                FSS Real-Time E-Library
                                <Badge className="bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] uppercase">
                                    Live APIs
                                </Badge>
                            </h1>
                            <p className="text-xs text-slate-400">
                                Federated Academic Research • 300M+ Papers, Preprints, Open-Access PDFs & Textbooks
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-2 bg-slate-900 p-1.5 rounded-2xl border border-slate-800">
                        <button
                            onClick={() => setActiveTab("global")}
                            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
                                activeTab === "global"
                                    ? "bg-indigo-600 text-white shadow-md"
                                    : "text-slate-400 hover:text-white"
                            }`}
                        >
                            <Globe className="w-4 h-4" />
                            Real-Time Research
                        </button>
                        <button
                            onClick={() => {
                                setActiveTab("shelf");
                                loadBookmarks();
                            }}
                            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
                                activeTab === "shelf"
                                    ? "bg-indigo-600 text-white shadow-md"
                                    : "text-slate-400 hover:text-white"
                            }`}
                        >
                            <BookmarkCheck className="w-4 h-4" />
                            My Research Shelf
                            {bookmarks.length > 0 && (
                                <span className="px-1.5 py-0.5 rounded-full bg-white/15 text-[10px]">
                                    {bookmarks.length}
                                </span>
                            )}
                        </button>
                        <button
                            onClick={() => setActiveTab("campus")}
                            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
                                activeTab === "campus"
                                    ? "bg-indigo-600 text-white shadow-md"
                                    : "text-slate-400 hover:text-white"
                            }`}
                        >
                            <BookOpen className="w-4 h-4" />
                            Campus OPAC
                        </button>
                    </div>
                </div>
            </div>

            {/* TAB 1: REAL-TIME GLOBAL E-LIBRARY */}
            {activeTab === "global" && (
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
                    {/* Hero Search Box */}
                    <div className="max-w-4xl mx-auto space-y-5">
                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                setSourceFilter("all");
                                runGlobalSearch(globalQuery, { source: "all" });
                            }}
                            className="relative group"
                        >
                            <div className="absolute -inset-0.5 bg-gradient-to-r from-indigo-500 via-purple-500 to-emerald-500 rounded-2xl blur opacity-25 group-focus-within:opacity-60 transition-opacity" />
                            <div className="relative flex items-center bg-slate-900 border border-slate-700 rounded-2xl p-2 gap-2">
                                <Search className="ml-3 h-5 w-5 text-slate-400 shrink-0" />
                                <Input
                                    placeholder="Search journals, STEM preprints, textbooks, authors, or DOI (e.g. 'Bayesian statistics', 'machine learning')..."
                                    className="border-0 bg-transparent text-base font-medium placeholder:text-slate-500 focus-visible:ring-0 h-11"
                                    value={globalQuery}
                                    onChange={(e) => setGlobalQuery(e.target.value)}
                                />
                                <Button
                                    type="submit"
                                    disabled={isGlobalSearching}
                                    className="h-11 px-6 rounded-xl bg-indigo-600 hover:bg-indigo-500 font-bold shrink-0"
                                >
                                    {isGlobalSearching ? (
                                        <Loader2 className="w-4 h-4 animate-spin" />
                                    ) : (
                                        "Search Live"
                                    )}
                                </Button>
                            </div>
                        </form>

                        {/* FSS Ibadan Quick-Research Topic Chips */}
                        <div className="flex flex-wrap items-center gap-2 justify-center">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mr-1">
                                FSS Research Topics:
                            </span>
                            {FSS_TOPIC_PRESETS.map((preset) => (
                                <button
                                    key={preset.label}
                                    onClick={() => {
                                        setSourceFilter("all");
                                        runGlobalSearch(preset.query, { source: "all" });
                                    }}
                                    className="px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-900 border border-slate-800 text-slate-300 hover:border-indigo-500/60 hover:text-white hover:bg-indigo-500/10 transition-all"
                                >
                                    {preset.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Filters Bar */}
                    <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
                        <div className="flex flex-wrap items-center gap-2">
                            <Filter className="w-4 h-4 text-slate-400 mr-1" />
                            {(
                                [
                                    { id: "all", label: "All Resources" },
                                    { id: "journal", label: "Journals & Papers" },
                                    { id: "preprint", label: "STEM Preprints" },
                                    { id: "book", label: "Books & Textbooks" },
                                ] as const
                            ).map((t) => (
                                <button
                                    key={t.id}
                                    onClick={() => {
                                        setTypeFilter(t.id);
                                        if (globalQuery.trim()) runGlobalSearch(globalQuery, { type: t.id });
                                    }}
                                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                                        typeFilter === t.id
                                            ? "bg-indigo-600 text-white"
                                            : "bg-slate-950 text-slate-400 border border-slate-800 hover:text-white"
                                    }`}
                                >
                                    {t.label}
                                </button>
                            ))}

                            <label className="flex items-center gap-2 ml-2 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer text-xs font-bold text-emerald-300">
                                <input
                                    type="checkbox"
                                    checked={openAccessOnly}
                                    onChange={(e) => {
                                        setOpenAccessOnly(e.target.checked);
                                        if (globalQuery.trim()) runGlobalSearch(globalQuery, { oa: e.target.checked });
                                    }}
                                    className="accent-emerald-500"
                                />
                                Free Full-Text / OA Only
                            </label>
                        </div>

                        <div className="flex items-center gap-2">
                            <select
                                value={yearFrom}
                                onChange={(e) => {
                                    setYearFrom(e.target.value);
                                    if (globalQuery.trim()) runGlobalSearch(globalQuery, { yr: e.target.value });
                                }}
                                className="h-9 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs font-bold text-slate-200"
                            >
                                <option value="">Any Year</option>
                                <option value="2024">Since 2024</option>
                                <option value="2021">Since 2021</option>
                                <option value="2016">Since 2016</option>
                                <option value="2010">Since 2010</option>
                            </select>

                            <select
                                value={sortBy}
                                onChange={(e) => {
                                    const val = e.target.value as any;
                                    setSortBy(val);
                                    if (globalQuery.trim()) runGlobalSearch(globalQuery, { sort: val });
                                }}
                                className="h-9 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs font-bold text-slate-200"
                            >
                                <option value="relevance">Sort: Relevance</option>
                                <option value="citations">Sort: Most Cited</option>
                                <option value="newest">Sort: Newest</option>
                            </select>
                        </div>
                    </div>

                    {/* Live Provider Telemetry Pills */}
                    {providerStats.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-slate-400 mr-1 flex items-center gap-1.5">
                                <Layers className="w-3.5 h-3.5 text-indigo-400" />
                                Sources ({globalResults.length} results{wasCached ? " • cached" : ""}):
                            </span>
                            <button
                                onClick={() => {
                                    setSourceFilter("all");
                                    runGlobalSearch(globalQuery, { source: "all" });
                                }}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                                    sourceFilter === "all"
                                        ? "bg-white text-slate-950 border-white"
                                        : "bg-slate-900 text-slate-400 border-slate-800 hover:text-white"
                                }`}
                            >
                                All Active
                            </button>
                            {providerStats.map((ps) => (
                                <button
                                    key={ps.source}
                                    onClick={() => {
                                        const next = sourceFilter === ps.source ? "all" : ps.source;
                                        setSourceFilter(next);
                                        runGlobalSearch(globalQuery, { source: next });
                                    }}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border flex items-center gap-1.5 transition-all ${
                                        sourceFilter === ps.source
                                            ? "bg-indigo-600 text-white border-indigo-400"
                                            : "bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-600"
                                    }`}
                                >
                                    <span
                                        className={`w-1.5 h-1.5 rounded-full ${
                                            ps.status === "ok" ? "bg-emerald-400" : "bg-rose-400"
                                        }`}
                                    />
                                    {ps.label}: {ps.count}
                                </button>
                            ))}
                        </div>
                    )}

                    {/* Results Grid */}
                    {isGlobalSearching ? (
                        <div className="py-24 flex flex-col items-center justify-center gap-4 text-center">
                            <Sparkles className="h-10 w-10 text-indigo-400 animate-spin" />
                            <div>
                                <p className="font-bold text-slate-200">Querying global academic repositories in real time...</p>
                                <p className="text-xs text-slate-500 mt-1">
                                    OpenAlex • arXiv • DOAJ • Open Library • Crossref • Project Gutenberg
                                </p>
                            </div>
                        </div>
                    ) : !hasSearchedOnce ? (
                        <div className="py-16 text-center bg-slate-900/50 border border-slate-800/80 rounded-3xl px-6 space-y-5">
                            <div className="w-16 h-16 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center mx-auto">
                                <Globe className="w-8 h-8 text-indigo-400" />
                            </div>
                            <div className="max-w-xl mx-auto space-y-2">
                                <h2 className="text-2xl font-black text-white">Start Your Academic Research</h2>
                                <p className="text-sm text-slate-400">
                                    Search live across 6+ international open-access research databases simultaneously. Download free PDFs, generate APA/MLA/Harvard/BibTeX citations, and organize papers into your personal Research Shelf.
                                </p>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3 max-w-4xl mx-auto pt-4">
                                {[
                                    { name: "OpenAlex", desc: "250M+ Papers" },
                                    { name: "arXiv", desc: "STEM PDFs" },
                                    { name: "DOAJ", desc: "Peer-Reviewed" },
                                    { name: "Open Library", desc: "30M+ Books" },
                                    { name: "Crossref", desc: "155M+ DOIs" },
                                    { name: "Gutenberg", desc: "70k+ E-Books" },
                                ].map((p) => (
                                    <div key={p.name} className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-center">
                                        <p className="text-xs font-black text-indigo-300">{p.name}</p>
                                        <p className="text-[10px] text-slate-500 mt-0.5">{p.desc}</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : globalResults.length === 0 ? (
                        <div className="py-20 text-center bg-slate-900/40 border border-slate-800 rounded-3xl">
                            <p className="text-slate-300 font-bold">No matching resources found for &ldquo;{globalQuery}&rdquo;.</p>
                            <p className="text-xs text-slate-500 mt-1">
                                Try broadening your keywords, disabling the Free PDF filter, or switching Resource Type to All.
                            </p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                            {globalResults.map((item) => {
                                const isSaved = savedExternalIds.has(`${item.source}:${item.id}`);
                                return (
                                    <div
                                        key={item.id}
                                        className="bg-slate-900 border border-slate-800 hover:border-indigo-500/40 rounded-2xl p-5 flex flex-col justify-between gap-4 transition-all"
                                    >
                                        <div className="flex gap-4">
                                            {item.coverUrl && (
                                                <img
                                                    src={item.coverUrl}
                                                    alt={item.title}
                                                    className="w-16 h-24 object-cover rounded-lg border border-slate-700 shrink-0 bg-slate-800"
                                                />
                                            )}
                                            <div className="min-w-0 flex-1 space-y-2">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <span
                                                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                                            SOURCE_BADGE_COLORS[item.source] ||
                                                            "bg-slate-800 text-slate-300 border-slate-700"
                                                        }`}
                                                    >
                                                        {item.sourceLabel}
                                                    </span>
                                                    {item.isOpenAccess && (
                                                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                                            {item.pdfUrl ? "Free PDF" : "Open Access"}
                                                        </span>
                                                    )}
                                                    {item.year && (
                                                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-800 text-slate-300">
                                                            {item.year}
                                                        </span>
                                                    )}
                                                    {typeof item.citationCount === "number" && item.citationCount > 0 && (
                                                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/10 text-amber-300">
                                                            Cited by {item.citationCount.toLocaleString()}
                                                        </span>
                                                    )}
                                                </div>

                                                <h3
                                                    onClick={() => setDetailResource(item)}
                                                    className="font-extrabold text-base text-white hover:text-indigo-300 cursor-pointer leading-snug line-clamp-2"
                                                >
                                                    {item.title}
                                                </h3>

                                                <p className="text-xs text-slate-400 line-clamp-1">
                                                    {item.authors}
                                                    {item.publisher ? ` • ${item.publisher}` : ""}
                                                </p>

                                                {item.tldr && (
                                                    <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-xs text-indigo-200">
                                                        <span className="font-black uppercase text-[10px] text-indigo-300 mr-1.5">
                                                            AI Summary:
                                                        </span>
                                                        {item.tldr}
                                                    </div>
                                                )}

                                                {item.abstract && (
                                                    <p className="text-xs text-slate-400 leading-relaxed line-clamp-3">
                                                        {item.abstract}
                                                    </p>
                                                )}
                                            </div>
                                        </div>

                                        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800/80">
                                            <div className="flex flex-wrap items-center gap-2">
                                                {item.pdfUrl && (
                                                    <a href={item.pdfUrl} target="_blank" rel="noopener noreferrer">
                                                        <Button
                                                            size="sm"
                                                            className="h-8 text-xs font-bold gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white"
                                                        >
                                                            <Download className="w-3.5 h-3.5" />
                                                            Read / PDF
                                                        </Button>
                                                    </a>
                                                )}
                                                {item.externalUrl && (
                                                    <a href={item.externalUrl} target="_blank" rel="noopener noreferrer">
                                                        <Button
                                                            variant="outline"
                                                            size="sm"
                                                            className="h-8 text-xs font-bold gap-1.5 bg-slate-950 border-slate-700 text-slate-200 hover:bg-slate-800"
                                                        >
                                                            <ExternalLink className="w-3.5 h-3.5" />
                                                            Source
                                                        </Button>
                                                    </a>
                                                )}
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={() => setDetailResource(item)}
                                                    className="h-8 text-xs font-bold text-slate-400 hover:text-white"
                                                >
                                                    Details
                                                </Button>
                                            </div>

                                            <div className="flex items-center gap-2">
                                                <CitationGenerator resource={item} />
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => {
                                                        setBookmarkModalResource(item);
                                                        setBookmarkFolder("General Research");
                                                        setBookmarkNotes("");
                                                    }}
                                                    className={`h-8 text-xs font-bold gap-1.5 ${
                                                        isSaved
                                                            ? "bg-indigo-600/20 border-indigo-500 text-indigo-300"
                                                            : "bg-slate-950 border-slate-700 text-slate-300 hover:bg-slate-800"
                                                    }`}
                                                >
                                                    {isSaved ? (
                                                        <>
                                                            <BookmarkCheck className="w-3.5 h-3.5" /> Saved
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Bookmark className="w-3.5 h-3.5" /> Save
                                                        </>
                                                    )}
                                                </Button>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {/* TAB 2: MY RESEARCH SHELF (SAVED BOOKMARKS & BIBLIOGRAPHY EXPORT) */}
            {activeTab === "shelf" && (
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900 border border-slate-800 rounded-2xl p-5">
                        <div>
                            <h2 className="text-xl font-black text-white flex items-center gap-2">
                                <FolderOpen className="w-5 h-5 text-indigo-400" />
                                My Research Shelf
                            </h2>
                            <p className="text-xs text-slate-400 mt-1">
                                Organize saved papers, textbooks, and notes for assignments and final-year projects.
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => exportFolderBibliography("apa")}
                                className="h-9 text-xs font-bold gap-1.5 bg-slate-950 border-slate-700 text-slate-200 hover:bg-slate-800"
                            >
                                <Copy className="w-3.5 h-3.5" />
                                Export APA Bibliography
                            </Button>
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => exportFolderBibliography("bibtex")}
                                className="h-9 text-xs font-bold gap-1.5 bg-slate-950 border-slate-700 text-slate-200 hover:bg-slate-800"
                            >
                                <Copy className="w-3.5 h-3.5" />
                                Export BibTeX
                            </Button>
                        </div>
                    </div>

                    {/* Folder Chips */}
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            onClick={() => setSelectedFolder("ALL")}
                            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border ${
                                selectedFolder === "ALL"
                                    ? "bg-indigo-600 text-white border-indigo-500"
                                    : "bg-slate-900 text-slate-400 border-slate-800 hover:text-white"
                            }`}
                        >
                            All Saved ({bookmarks.length})
                        </button>
                        {folders.map((f) => {
                            const count = bookmarks.filter((b) => (b.folderName || "General Research") === f).length;
                            return (
                                <button
                                    key={f}
                                    onClick={() => setSelectedFolder(f)}
                                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border ${
                                        selectedFolder === f
                                            ? "bg-indigo-600 text-white border-indigo-500"
                                            : "bg-slate-900 text-slate-400 border-slate-800 hover:text-white"
                                    }`}
                                >
                                    {f} ({count})
                                </button>
                            );
                        })}
                    </div>

                    {loadingBookmarks ? (
                        <div className="py-20 flex justify-center">
                            <Loader2 className="w-8 h-8 animate-spin text-indigo-400" />
                        </div>
                    ) : filteredBookmarks.length === 0 ? (
                        <div className="py-20 text-center bg-slate-900/40 border border-slate-800 rounded-3xl space-y-3">
                            <Bookmark className="w-10 h-10 text-slate-600 mx-auto" />
                            <p className="font-bold text-slate-300">No saved research items yet.</p>
                            <p className="text-xs text-slate-500">
                                Search in the Real-Time Research tab and click &ldquo;Save&rdquo; on any paper or book.
                            </p>
                            <Button onClick={() => setActiveTab("global")} className="bg-indigo-600 hover:bg-indigo-500 font-bold mt-2">
                                Explore E-Library
                            </Button>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                            {filteredBookmarks.map((b) => (
                                <div
                                    key={b.id}
                                    className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4"
                                >
                                    <div className="space-y-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                                <Badge className="bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[10px]">
                                                    {b.folderName || "General Research"}
                                                </Badge>
                                                <Badge className="bg-slate-800 text-slate-300 text-[10px] uppercase">
                                                    {b.source}
                                                </Badge>
                                                {b.publicationYear && (
                                                    <span className="text-[11px] text-slate-400 font-bold">{b.publicationYear}</span>
                                                )}
                                            </div>
                                        </div>
                                        <h3 className="font-extrabold text-base text-white leading-snug">{b.title}</h3>
                                        <p className="text-xs text-slate-400">
                                            {b.authors || "Unknown Author"}
                                            {b.publisher ? ` • ${b.publisher}` : ""}
                                        </p>
                                        {b.notes && (
                                            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-200 flex items-start gap-2">
                                                <StickyNote className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                                                <span>{b.notes}</span>
                                            </div>
                                        )}
                                    </div>

                                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800">
                                        <div className="flex items-center gap-2">
                                            {b.pdfUrl && (
                                                <a href={b.pdfUrl} target="_blank" rel="noopener noreferrer">
                                                    <Button size="sm" className="h-8 text-xs font-bold gap-1.5 bg-emerald-600 hover:bg-emerald-500">
                                                        <Download className="w-3.5 h-3.5" /> PDF
                                                    </Button>
                                                </a>
                                            )}
                                            {b.externalUrl && (
                                                <a href={b.externalUrl} target="_blank" rel="noopener noreferrer">
                                                    <Button variant="outline" size="sm" className="h-8 text-xs font-bold gap-1.5 bg-slate-950 border-slate-700 text-slate-200">
                                                        <ExternalLink className="w-3.5 h-3.5" /> Open
                                                    </Button>
                                                </a>
                                            )}
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                onClick={() => setEditingBookmark({ ...b })}
                                                className="h-8 text-xs font-bold text-slate-400 hover:text-white"
                                            >
                                                Edit Notes
                                            </Button>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <CitationGenerator resource={b} />
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                onClick={() => handleDeleteBookmark(b.id)}
                                                className="h-8 w-8 p-0 text-rose-400 hover:text-rose-300 hover:bg-rose-500/10"
                                                title="Remove bookmark"
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </Button>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* TAB 3: CAMPUS LIBRARY (LOCAL PHYSICAL + UPLOADED DIGITAL OPAC) */}
            {activeTab === "campus" && (
                <div className="flex">
                    <div className="w-64 bg-slate-900 border-r border-slate-800 p-6 hidden lg:flex flex-col gap-6 min-h-[calc(100vh-80px)]">
                        <div>
                            <h2 className="font-black text-lg flex items-center gap-2">
                                <BookOpen className="text-indigo-500 w-5 h-5" /> Campus OPAC
                            </h2>
                            <p className="text-[10px] text-slate-500 font-bold tracking-widest mt-1 uppercase">
                                Physical Shelves & Local PDFs
                            </p>
                        </div>

                        <div className="space-y-3">
                            <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest">Department</h3>
                            {[
                                "Statistics",
                                "Computer Science",
                                "Business Administration",
                                "Accountancy",
                                "Artificial Intelligence",
                                "Networking & Cloud",
                            ].map((dept) => (
                                <label key={dept} className="flex items-center gap-2.5 cursor-pointer">
                                    <input
                                        type="radio"
                                        name="localDept"
                                        checked={localDept === dept}
                                        onChange={() => setLocalDept(localDept === dept ? "" : dept)}
                                        className="accent-indigo-500 w-4 h-4"
                                    />
                                    <span className="text-xs font-bold text-slate-300">{dept}</span>
                                </label>
                            ))}
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setLocalDept("")}
                                className="text-xs w-full text-slate-400 hover:text-white"
                            >
                                Clear Filter
                            </Button>
                        </div>
                    </div>

                    <div className="flex-1 p-6 lg:p-10 space-y-8">
                        <div className="max-w-3xl mx-auto">
                            <div className="relative flex items-center">
                                <Search className="absolute left-5 h-5 w-5 text-slate-400" />
                                <Input
                                    placeholder="Search physical campus library books and uploaded institutional PDFs..."
                                    className="h-14 pl-14 rounded-2xl bg-slate-900 border-slate-800 text-base font-semibold"
                                    value={localQuery}
                                    onChange={(e) => setLocalQuery(e.target.value)}
                                />
                            </div>
                        </div>

                        {isLocalSearching ? (
                            <div className="flex justify-center py-20">
                                <Sparkles className="h-9 w-9 text-indigo-500 animate-spin" />
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
                                <div className="space-y-4">
                                    <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
                                        <Book className="h-5 w-5 text-indigo-400" />
                                        <h2 className="text-lg font-black">Physical Books ({physicalBooks.length})</h2>
                                    </div>
                                    {physicalBooks.length === 0 ? (
                                        <p className="text-sm text-slate-500 italic">No physical catalog books matched.</p>
                                    ) : (
                                        physicalBooks.map((b) => (
                                            <div key={b.id} className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                                                <div className="flex justify-between gap-2">
                                                    <div>
                                                        <h3 className="font-bold text-white">{b.title}</h3>
                                                        <p className="text-xs text-slate-400">{b.authors || b.author}</p>
                                                    </div>
                                                    <Badge className="bg-indigo-500/15 text-indigo-300 h-fit">
                                                        {b.availableCopies ?? b.copiesAvailable ?? 1} avail
                                                    </Badge>
                                                </div>
                                                <div className="flex items-center justify-between pt-2 border-t border-slate-800">
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        onClick={() => {
                                                            setSelectedShelf(b.shelfLocation || "A1");
                                                            setSelectedTitle(b.title);
                                                            setMapOpen(true);
                                                        }}
                                                        className="h-8 text-xs bg-slate-950 border-slate-700"
                                                    >
                                                        Locate Shelf ({b.shelfLocation || "A1"})
                                                    </Button>
                                                    <CitationGenerator resource={b} />
                                                </div>
                                            </div>
                                        ))
                                    )}
                                </div>

                                <div className="space-y-4">
                                    <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
                                        <Database className="h-5 w-5 text-purple-400" />
                                        <h2 className="text-lg font-black">Institutional Digital Assets ({digitalAssets.length})</h2>
                                    </div>
                                    {digitalAssets.length === 0 ? (
                                        <p className="text-sm text-slate-500 italic">No local digital uploads matched.</p>
                                    ) : (
                                        digitalAssets.map((a) => (
                                            <div key={a.id} className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                                                <div className="flex items-center gap-2">
                                                    {getFormatIcon(a.format)}
                                                    <h3 className="font-bold text-white">{a.title}</h3>
                                                </div>
                                                <p className="text-xs text-slate-400">{a.authors || a.department}</p>
                                                <div className="flex items-center justify-between pt-2 border-t border-slate-800">
                                                    {a.fileUrl && (
                                                        <a href={a.fileUrl} target="_blank" rel="noopener noreferrer">
                                                            <Button size="sm" className="h-8 text-xs bg-indigo-600 hover:bg-indigo-500">
                                                                Open File
                                                            </Button>
                                                        </a>
                                                    )}
                                                    <CitationGenerator resource={a} />
                                                </div>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Resource Details Modal */}
            <Dialog open={Boolean(detailResource)} onOpenChange={(o) => !o && setDetailResource(null)}>
                <DialogContent className="bg-slate-950 text-white border-slate-800 sm:max-w-2xl max-h-[85vh] overflow-y-auto">
                    {detailResource && (
                        <>
                            <DialogHeader>
                                <div className="flex flex-wrap gap-2 mb-2">
                                    <Badge className="bg-indigo-500/20 text-indigo-300 border-indigo-500/30">
                                        {detailResource.sourceLabel}
                                    </Badge>
                                    {detailResource.year && (
                                        <Badge className="bg-slate-800 text-slate-200">{detailResource.year}</Badge>
                                    )}
                                    {detailResource.isOpenAccess && (
                                        <Badge className="bg-emerald-500/20 text-emerald-300">Open Access</Badge>
                                    )}
                                </div>
                                <DialogTitle className="text-xl font-black leading-snug">
                                    {detailResource.title}
                                </DialogTitle>
                            </DialogHeader>
                            <div className="space-y-4 text-sm mt-2">
                                <p className="text-slate-300 font-semibold">{detailResource.authors}</p>
                                {detailResource.publisher && (
                                    <p className="text-xs text-slate-400">
                                        Published in / by: <span className="text-slate-200">{detailResource.publisher}</span>
                                    </p>
                                )}
                                {detailResource.doi && (
                                    <p className="text-xs font-mono text-indigo-300">DOI: {detailResource.doi}</p>
                                )}
                                {detailResource.abstract && (
                                    <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 leading-relaxed">
                                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">
                                            Abstract / Summary
                                        </p>
                                        {detailResource.abstract}
                                    </div>
                                )}
                                {detailResource.subjects.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5">
                                        {detailResource.subjects.map((s) => (
                                            <span key={s} className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-300">
                                                {s}
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>
                            <DialogFooter className="mt-4 flex flex-wrap gap-2">
                                {detailResource.pdfUrl && (
                                    <a href={detailResource.pdfUrl} target="_blank" rel="noopener noreferrer">
                                        <Button className="bg-emerald-600 hover:bg-emerald-500 font-bold gap-2">
                                            <Download className="w-4 h-4" /> Read / Download PDF
                                        </Button>
                                    </a>
                                )}
                                {detailResource.externalUrl && (
                                    <a href={detailResource.externalUrl} target="_blank" rel="noopener noreferrer">
                                        <Button variant="outline" className="bg-slate-900 border-slate-700 font-bold gap-2">
                                            <ExternalLink className="w-4 h-4" /> View Original Source
                                        </Button>
                                    </a>
                                )}
                                <Button
                                    onClick={() => {
                                        const r = detailResource;
                                        setDetailResource(null);
                                        setBookmarkModalResource(r);
                                    }}
                                    className="bg-indigo-600 hover:bg-indigo-500 font-bold gap-2"
                                >
                                    <Bookmark className="w-4 h-4" /> Save to Research Shelf
                                </Button>
                            </DialogFooter>
                        </>
                    )}
                </DialogContent>
            </Dialog>

            {/* Save Bookmark Modal */}
            <Dialog open={Boolean(bookmarkModalResource)} onOpenChange={(o) => !o && setBookmarkModalResource(null)}>
                <DialogContent className="bg-slate-950 text-white border-slate-800 sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle className="text-lg font-black">Save to My Research Shelf</DialogTitle>
                    </DialogHeader>
                    {bookmarkModalResource && (
                        <div className="space-y-4 mt-2">
                            <p className="text-xs font-bold text-indigo-300 line-clamp-2">{bookmarkModalResource.title}</p>
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-slate-400">Research Folder</label>
                                <Input
                                    value={bookmarkFolder}
                                    onChange={(e) => setBookmarkFolder(e.target.value)}
                                    placeholder="e.g. Final Year Project, STA 313"
                                    className="bg-slate-900 border-slate-700"
                                />
                                <div className="flex flex-wrap gap-1.5 pt-1">
                                    {folders.slice(0, 5).map((f) => (
                                        <button
                                            key={f}
                                            type="button"
                                            onClick={() => setBookmarkFolder(f)}
                                            className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[10px] text-slate-300 hover:border-indigo-500"
                                        >
                                            {f}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-slate-400">Personal Research Notes (optional)</label>
                                <textarea
                                    rows={3}
                                    value={bookmarkNotes}
                                    onChange={(e) => setBookmarkNotes(e.target.value)}
                                    placeholder="Key takeaway, chapter to cite, methodology note..."
                                    className="w-full rounded-xl bg-slate-900 border border-slate-700 p-3 text-xs text-white focus:outline-none focus:border-indigo-500"
                                />
                            </div>
                        </div>
                    )}
                    <DialogFooter className="mt-4">
                        <Button variant="ghost" onClick={() => setBookmarkModalResource(null)}>
                            Cancel
                        </Button>
                        <Button onClick={handleSaveBookmark} disabled={savingBookmark} className="bg-indigo-600 hover:bg-indigo-500 font-bold">
                            {savingBookmark ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save Resource"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Edit Saved Bookmark Modal */}
            <Dialog open={Boolean(editingBookmark)} onOpenChange={(o) => !o && setEditingBookmark(null)}>
                <DialogContent className="bg-slate-950 text-white border-slate-800 sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle className="text-lg font-black">Edit Research Notes</DialogTitle>
                    </DialogHeader>
                    {editingBookmark && (
                        <div className="space-y-4 mt-2">
                            <p className="text-xs font-bold text-indigo-300 line-clamp-2">{editingBookmark.title}</p>
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-slate-400">Folder</label>
                                <Input
                                    value={editingBookmark.folderName || ""}
                                    onChange={(e) => setEditingBookmark({ ...editingBookmark, folderName: e.target.value })}
                                    className="bg-slate-900 border-slate-700"
                                />
                            </div>
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-slate-400">Notes</label>
                                <textarea
                                    rows={4}
                                    value={editingBookmark.notes || ""}
                                    onChange={(e) => setEditingBookmark({ ...editingBookmark, notes: e.target.value })}
                                    className="w-full rounded-xl bg-slate-900 border border-slate-700 p-3 text-xs text-white"
                                />
                            </div>
                        </div>
                    )}
                    <DialogFooter className="mt-4">
                        <Button variant="ghost" onClick={() => setEditingBookmark(null)}>
                            Cancel
                        </Button>
                        <Button onClick={handleUpdateBookmark} className="bg-indigo-600 hover:bg-indigo-500 font-bold">
                            Save Changes
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Live Shelf Map & AI ChatBot */}
            <LiveShelfMap
                open={mapOpen}
                onOpenChange={setMapOpen}
                shelfLocation={selectedShelf || undefined}
                bookTitle={selectedTitle}
            />
            <LibraryChatBot />
        </div>
    );
}
