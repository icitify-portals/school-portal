"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
    Globe,
    Key,
    Save,
    Loader2,
    BarChart3,
    CheckCircle2,
    BookOpen,
    ExternalLink,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
    getELibraryAdminConfigAction,
    saveELibraryAdminConfigAction,
} from "@/actions/elibrary";

const FREE_PROVIDERS = [
    { key: "openalex", name: "OpenAlex", desc: "250M+ scholarly works, journals & OA PDFs (No key needed)" },
    { key: "arxiv", name: "arXiv", desc: "2.4M+ STEM, Statistics, AI & Math preprints with direct PDFs" },
    { key: "doaj", name: "DOAJ", desc: "10M+ peer-reviewed open-access journal articles" },
    { key: "openlibrary", name: "Open Library", desc: "30M+ books, textbooks & cover images" },
    { key: "crossref", name: "Crossref", desc: "155M+ authoritative DOI scholarly records" },
    { key: "gutendex", name: "Project Gutenberg (Gutendex)", desc: "70,000+ free public-domain full-text e-books" },
];

export default function ELibraryAdminSettingsPage() {
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [enabledProviders, setEnabledProviders] = useState<Record<string, boolean>>({});
    const [configuredKeys, setConfiguredKeys] = useState<any>({});
    const [analytics, setAnalytics] = useState<any>({ totalSearches: 0, totalBookmarks: 0, topQueries: [] });

    const [coreKey, setCoreKey] = useState("");
    const [s2Key, setS2Key] = useState("");
    const [gBooksKey, setGBooksKey] = useState("");
    const [serpKey, setSerpKey] = useState("");

    useEffect(() => {
        loadConfig();
    }, []);

    async function loadConfig() {
        setLoading(true);
        const res = await getELibraryAdminConfigAction();
        setLoading(false);
        if (res.success && res.data) {
            setEnabledProviders(res.data.enabledProviders || {});
            setConfiguredKeys(res.data.configuredKeys || {});
            setAnalytics(res.data.analytics || { totalSearches: 0, totalBookmarks: 0, topQueries: [] });
        } else {
            toast.error(res.error || "Failed to load E-Library settings");
        }
    }

    async function handleSave() {
        setSaving(true);
        const res = await saveELibraryAdminConfigAction({
            enabledProviders,
            apiKeys: {
                core: coreKey,
                semanticScholar: s2Key,
                googleBooks: gBooksKey,
                serpApi: serpKey,
            },
        });
        setSaving(false);
        if (res.success) {
            toast.success("E-Library API configuration saved!");
            setCoreKey("");
            setS2Key("");
            setGBooksKey("");
            setSerpKey("");
            await loadConfig();
        } else {
            toast.error(res.error || "Save failed");
        }
    }

    if (loading) {
        return (
            <div className="p-12 flex justify-center">
                <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
            </div>
        );
    }

    return (
        <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2.5">
                        <Globe className="w-7 h-7 text-indigo-600" />
                        Real-Time E-Library APIs & Analytics
                    </h1>
                    <p className="text-sm text-slate-500 mt-1">
                        Manage free open-access research APIs, plug in optional/paid keys, and monitor student research usage.
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <Button asChild variant="outline" className="gap-2 rounded-xl font-bold">
                        <Link href="/library">
                            <BookOpen className="w-4 h-4" />
                            Open Student E-Library
                            <ExternalLink className="w-3.5 h-3.5" />
                        </Link>
                    </Button>
                    <Button onClick={handleSave} disabled={saving} className="gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 font-bold">
                        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                        Save Settings
                    </Button>
                </div>
            </div>

            {/* Analytics Overview */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Card className="border-slate-200 rounded-2xl">
                    <CardContent className="p-5">
                        <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Live Research Searches</p>
                        <p className="text-3xl font-black text-slate-900 mt-1">{analytics.totalSearches.toLocaleString()}</p>
                    </CardContent>
                </Card>
                <Card className="border-slate-200 rounded-2xl">
                    <CardContent className="p-5">
                        <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Saved Student Bookmarks</p>
                        <p className="text-3xl font-black text-indigo-600 mt-1">{analytics.totalBookmarks.toLocaleString()}</p>
                    </CardContent>
                </Card>
                <Card className="border-slate-200 rounded-2xl">
                    <CardContent className="p-5">
                        <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Active Free APIs</p>
                        <p className="text-3xl font-black text-emerald-600 mt-1">
                            {FREE_PROVIDERS.filter((p) => enabledProviders[p.key] !== false).length} / {FREE_PROVIDERS.length}
                        </p>
                    </CardContent>
                </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Free Zero-Key Providers */}
                <Card className="border-slate-200 rounded-2xl">
                    <CardHeader>
                        <CardTitle className="text-base font-black flex items-center gap-2">
                            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                            Free Zero-Key Real-Time Providers
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        {FREE_PROVIDERS.map((p) => {
                            const isOn = enabledProviders[p.key] !== false;
                            return (
                                <label
                                    key={p.key}
                                    className="flex items-start justify-between gap-4 p-3.5 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer"
                                >
                                    <div>
                                        <p className="font-bold text-sm text-slate-900">{p.name}</p>
                                        <p className="text-xs text-slate-500 mt-0.5">{p.desc}</p>
                                    </div>
                                    <input
                                        type="checkbox"
                                        checked={isOn}
                                        onChange={(e) =>
                                            setEnabledProviders((prev) => ({ ...prev, [p.key]: e.target.checked }))
                                        }
                                        className="w-4 h-4 accent-indigo-600 mt-1"
                                    />
                                </label>
                            );
                        })}
                    </CardContent>
                </Card>

                {/* Optional & Paid API Keys */}
                <Card className="border-slate-200 rounded-2xl">
                    <CardHeader>
                        <CardTitle className="text-base font-black flex items-center gap-2">
                            <Key className="w-5 h-5 text-amber-600" />
                            Optional / Paid API Adapters
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <p className="text-xs text-slate-500">
                            Leave blank to keep existing keys. Once a key is added, that provider automatically activates in the student E-Library search.
                        </p>

                        <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                                <label className="text-xs font-bold text-slate-700">CORE API Key (Free — Full-Text Theses & PDFs)</label>
                                {configuredKeys.core && <Badge className="bg-emerald-100 text-emerald-800 text-[10px]">Active ({configuredKeys.coreMasked})</Badge>}
                            </div>
                            <Input
                                type="password"
                                value={coreKey}
                                onChange={(e) => setCoreKey(e.target.value)}
                                placeholder="Enter CORE v3 API key..."
                                className="rounded-xl"
                            />
                        </div>

                        <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                                <label className="text-xs font-bold text-slate-700">Semantic Scholar API Key (Free — AI TL;DR Summaries)</label>
                                {configuredKeys.semanticScholar && <Badge className="bg-emerald-100 text-emerald-800 text-[10px]">Active ({configuredKeys.semanticScholarMasked})</Badge>}
                            </div>
                            <Input
                                type="password"
                                value={s2Key}
                                onChange={(e) => setS2Key(e.target.value)}
                                placeholder="Enter Semantic Scholar x-api-key..."
                                className="rounded-xl"
                            />
                        </div>

                        <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                                <label className="text-xs font-bold text-slate-700">Google Books API Key (Free Tier — 1,000 req/day)</label>
                                {configuredKeys.googleBooks && <Badge className="bg-emerald-100 text-emerald-800 text-[10px]">Active ({configuredKeys.googleBooksMasked})</Badge>}
                            </div>
                            <Input
                                type="password"
                                value={gBooksKey}
                                onChange={(e) => setGBooksKey(e.target.value)}
                                placeholder="Enter Google Cloud Books API key..."
                                className="rounded-xl"
                            />
                        </div>

                        <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                                <label className="text-xs font-bold text-slate-700">SerpApi Key (Paid — Live Google Scholar Results)</label>
                                {configuredKeys.serpApi && <Badge className="bg-emerald-100 text-emerald-800 text-[10px]">Active ({configuredKeys.serpApiMasked})</Badge>}
                            </div>
                            <Input
                                type="password"
                                value={serpKey}
                                onChange={(e) => setSerpKey(e.target.value)}
                                placeholder="Enter SerpApi key..."
                                className="rounded-xl"
                            />
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* Top Student Research Queries */}
            {analytics.topQueries?.length > 0 && (
                <Card className="border-slate-200 rounded-2xl">
                    <CardHeader>
                        <CardTitle className="text-base font-black flex items-center gap-2">
                            <BarChart3 className="w-5 h-5 text-indigo-600" />
                            Top Student Research Topics
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="flex flex-wrap gap-2">
                            {analytics.topQueries.map((q: any) => (
                                <Badge key={q.query} variant="outline" className="px-3 py-1.5 text-xs font-semibold">
                                    {q.query} <span className="ml-1.5 text-indigo-600 font-black">({q.count})</span>
                                </Badge>
                            ))}
                        </div>
                    </CardContent>
                </Card>
            )}
        </div>
    );
}
