"use client";

import React from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Copy, Quote } from 'lucide-react';
import { toast } from 'sonner';

export default function CitationGenerator({ resource }: { resource: any }) {
    const year = resource.publicationYear || resource.year || 'n.d.';
    const authors = resource.authors || 'Unknown Author';
    const title = resource.title || 'Untitled';
    const publisher = resource.publisher || 'Independent';
    const doi = resource.doi ? String(resource.doi).replace(/^https?:\/\/doi\.org\//i, '') : null;
    const doiUrl = doi ? `https://doi.org/${doi}` : (resource.externalUrl || resource.pdfUrl || '');
    const isArticle = resource.type === 'journal' || resource.type === 'preprint' || resource.resourceType === 'journal';

    const makeBibtexKey = () => {
        const firstAuthor = String(authors).split(',')[0].split(' ')[0].toLowerCase().replace(/[^a-z0-9]/g, '');
        const firstTitleWord = String(title).split(' ')[0].toLowerCase().replace(/[^a-z0-9]/g, '');
        return `${firstAuthor || 'unknown'}${year === 'n.d.' ? '' : year}${firstTitleWord || 'ref'}`;
    };

    const citations = {
        APA: `${authors} (${year}). ${title}. ${publisher}.${doiUrl ? ` ${doiUrl}` : ''}`,
        MLA: `${authors}. "${title}." ${publisher}, ${year}.${doiUrl ? ` ${doiUrl}.` : ''}`,
        Harvard: `${authors} (${year}) '${title}', ${publisher}.${doiUrl ? ` Available at: ${doiUrl}.` : ''}`,
        Chicago: `${authors}. ${year}. "${title}." ${publisher}.${doiUrl ? ` ${doiUrl}.` : ''}`,
        BibTeX: `@${isArticle ? 'article' : 'book'}{${makeBibtexKey()},\n  author = {${authors}},\n  title = {${title}},\n  year = {${year}},\n  ${isArticle ? 'journal' : 'publisher'} = {${publisher}}${doi ? `,\n  doi = {${doi}}` : ''}${doiUrl && !doi ? `,\n  url = {${doiUrl}}` : ''}\n}`
    };

    const handleCopy = (text: string) => {
        navigator.clipboard.writeText(text);
        toast.success("Citation copied to clipboard!");
    };

    return (
        <Dialog>
            <DialogTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 text-xs font-bold gap-1.5 bg-slate-900 border-slate-700 hover:bg-slate-800 hover:border-slate-600 text-slate-200">
                    <Quote className="h-3.5 w-3.5 text-indigo-400" />
                    Cite
                </Button>
            </DialogTrigger>
            <DialogContent className="bg-slate-950 text-white border-slate-800 sm:max-w-[540px]">
                <DialogHeader>
                    <DialogTitle className="text-xl font-black">Academic Citation Generator</DialogTitle>
                </DialogHeader>
                <Tabs defaultValue="APA" className="w-full mt-3">
                    <TabsList className="grid w-full grid-cols-5 bg-slate-900">
                        <TabsTrigger value="APA">APA 7</TabsTrigger>
                        <TabsTrigger value="MLA">MLA 9</TabsTrigger>
                        <TabsTrigger value="Harvard">Harvard</TabsTrigger>
                        <TabsTrigger value="Chicago">Chicago</TabsTrigger>
                        <TabsTrigger value="BibTeX">BibTeX</TabsTrigger>
                    </TabsList>
                    {Object.entries(citations).map(([format, text]) => (
                        <TabsContent key={format} value={format} className="mt-4">
                            <div className={`p-4 bg-slate-900 rounded-xl border border-slate-800 text-sm font-medium leading-relaxed whitespace-pre-wrap break-words ${format === 'BibTeX' ? 'font-mono text-xs' : 'font-serif'}`}>
                                {text}
                            </div>
                            <Button
                                onClick={() => handleCopy(text)}
                                className="w-full mt-4 bg-indigo-600 hover:bg-indigo-700 font-bold"
                            >
                                <Copy className="mr-2 h-4 w-4" /> Copy {format} Citation
                            </Button>
                        </TabsContent>
                    ))}
                </Tabs>
            </DialogContent>
        </Dialog>
    );
}
