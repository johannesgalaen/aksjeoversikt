"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { Placeholder } from "@tiptap/extensions";
import {
  Bold,
  Code,
  Columns3,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  List,
  ListOrdered,
  Loader2,
  Minus,
  Quote,
  Redo2,
  Rows3,
  Table as TableIcon,
  Trash2,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { useToast } from "@/contexts/ToastContext";
import { markdownToEditorHtml, tiptapJsonToMarkdown } from "./thesisMarkdown";

export interface ThesisBlockEditorProps {
  /** Company ticker used for image uploads (`POST /api/companies/<ticker>/assets`) */
  ticker: string;
  /** Markdown content for the organic thesis body */
  markdown: string;
  /** Called with serialized clean GFM Markdown whenever the document changes */
  onChange: (md: string) => void;
  /** Disable editing (read-only mode) */
  disabled?: boolean;
  /** Placeholder shown on empty document */
  placeholder?: string;
  className?: string;
}

interface SlashCommandItem {
  id: "h2" | "h3" | "bullet" | "ordered" | "table" | "quote" | "image" | "hr";
  label: string;
  hint: string;
  keywords: string;
  icon: LucideIcon;
}

const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    id: "h2",
    label: "Overskrift 2",
    hint: "Ny hovedseksjon (##)",
    keywords: "h2 overskrift seksjon heading",
    icon: Heading2,
  },
  {
    id: "h3",
    label: "Overskrift 3",
    hint: "Underoverskrift (###)",
    keywords: "h3 underoverskrift heading",
    icon: Heading3,
  },
  {
    id: "bullet",
    label: "Punktliste",
    hint: "Unummerert liste",
    keywords: "punkt liste bullet ul",
    icon: List,
  },
  {
    id: "ordered",
    label: "Nummerliste",
    hint: "Nummerert liste (1. 2. 3.)",
    keywords: "nummer liste ordered ol",
    icon: ListOrdered,
  },
  {
    id: "table",
    label: "Tabell",
    hint: "Redigerbar 3×3 tabell",
    keywords: "tabell table rader kolonner",
    icon: TableIcon,
  },
  {
    id: "quote",
    label: "Sitat / Callout",
    hint: "Uthevet merknad eller sitat",
    keywords: "sitat quote callout notat",
    icon: Quote,
  },
  {
    id: "image",
    label: "Bilde",
    hint: "Last opp PNG/JPG/WebP til lokal assets/",
    keywords: "bilde image skjermbilde figur",
    icon: ImagePlus,
  },
  {
    id: "hr",
    label: "Skillelinje",
    hint: "Horisontal hårlinje (---)",
    keywords: "skillelinje divider hr linje",
    icon: Minus,
  },
] as const;

interface AssetUploadResponse {
  ok?: boolean;
  filename?: string;
  markdownPath?: string;
  url?: string;
  error?: string;
}

const ACCEPTED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

export function ThesisBlockEditor({
  ticker,
  markdown,
  onChange,
  disabled = false,
  placeholder = "Skriv tesen her, lim inn skjermbilder (⌘V), eller skriv / for å sette inn blokker og tabeller...",
  className = "",
}: ThesisBlockEditorProps) {
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastEmittedRef = useRef<string>(markdown);
  const onChangeRef = useRef(onChange);
  const tickerRef = useRef(ticker);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    tickerRef.current = ticker;
  }, [ticker]);

  const [uploadingImage, setUploadingImage] = useState(false);
  const [slashState, setSlashState] = useState<{
    open: boolean;
    query: string;
    from: number;
    to: number;
    selectedIdx: number;
  }>({ open: false, query: "", from: 0, to: 0, selectedIdx: 0 });
  const [, setSelectionTick] = useState(0);

  const uploadImageFile = useCallback(
    async (file: File): Promise<{ url: string; alt: string } | null> => {
      if (!ACCEPTED_IMAGE_TYPES.has(file.type)) {
        toast.error("Ugyldig bildeformat", "Kun PNG, JPG, WebP og GIF støttes.");
        return null;
      }
      if (file.size > 10 * 1024 * 1024) {
        toast.error("Bildet er for stort", "Maksimal filstørrelse er 10 MB.");
        return null;
      }

      setUploadingImage(true);
      try {
        const formData = new FormData();
        formData.append("file", file);
        const res = await fetch(
          `/api/companies/${encodeURIComponent(tickerRef.current)}/assets`,
          {
            method: "POST",
            body: formData,
          }
        );
        const data = (await res.json().catch(() => ({}))) as AssetUploadResponse;
        if (!res.ok || !data.url) {
          toast.error("Kunne ikke laste opp bilde", data.error ?? "Ukjent feil fra server.");
          return null;
        }
        const alt = (data.filename ?? file.name ?? "bilde").replace(/\.[^.]+$/, "");
        toast.success("Bilde lagret", `Lagret lokalt i assets/${data.filename ?? ""}`);
        return { url: data.url, alt };
      } catch {
        toast.error("Nettverksfeil", "Kunne ikke laste opp bildet til lokal assets-mappe.");
        return null;
      } finally {
        setUploadingImage(false);
      }
    },
    [toast]
  );

  const initialHtml = useMemo(
    () => markdownToEditorHtml(markdown, ticker),
    // Initial render HTML only; subsequent external changes sync via effect below
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const editor = useEditor({
    immediatelyRender: false,
    editable: !disabled,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
      }),
      TableKit.configure({
        table: { resizable: false },
      }),
      Image.configure({
        inline: false,
        allowBase64: false,
      }),
      Placeholder.configure({
        placeholder,
      }),
    ],
    content: initialHtml,
    editorProps: {
      attributes: {
        class: "thesis-editor-prose px-4 py-3.5",
        spellcheck: "true",
      },
      handlePaste: (view, event) => {
        if (disabled) return false;
        const files = Array.from(event.clipboardData?.files ?? []).filter((f) =>
          ACCEPTED_IMAGE_TYPES.has(f.type)
        );
        if (files.length === 0) return false;
        event.preventDefault();
        void (async () => {
          for (const file of files) {
            const uploaded = await uploadImageFile(file);
            if (uploaded) {
              const node = view.state.schema.nodes.image?.create({
                src: uploaded.url,
                alt: uploaded.alt,
              });
              if (node) {
                view.dispatch(view.state.tr.replaceSelectionWith(node));
              }
            }
          }
        })();
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        if (disabled || moved) return false;
        const files = Array.from(event.dataTransfer?.files ?? []).filter((f) =>
          ACCEPTED_IMAGE_TYPES.has(f.type)
        );
        if (files.length === 0) return false;
        event.preventDefault();
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
        void (async () => {
          for (const file of files) {
            const uploaded = await uploadImageFile(file);
            if (uploaded) {
              const node = view.state.schema.nodes.image?.create({
                src: uploaded.url,
                alt: uploaded.alt,
              });
              if (node) {
                const pos = coords?.pos ?? view.state.selection.from;
                view.dispatch(view.state.tr.insert(pos, node));
              }
            }
          }
        })();
        return true;
      },
    },
    onSelectionUpdate: ({ editor: ed }) => {
      setSelectionTick((t) => t + 1);
      // Detect `/command` at cursor inside current text block
      const { state } = ed;
      const { $from, empty } = state.selection;
      if (!empty || disabled) {
        setSlashState((prev) => (prev.open ? { ...prev, open: false } : prev));
        return;
      }
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\n", "\uFFFC");
      const match = textBefore.match(/(?:^|\s)\/([a-zA-ZæøåÆØÅ0-9_-]*)$/);
      if (match) {
        const query = match[1] ?? "";
        const slashLen = query.length + 1;
        setSlashState({
          open: true,
          query,
          from: $from.pos - slashLen,
          to: $from.pos,
          selectedIdx: 0,
        });
      } else {
        setSlashState((prev) => (prev.open ? { ...prev, open: false } : prev));
      }
    },
    onUpdate: ({ editor: ed }) => {
      const md = tiptapJsonToMarkdown(ed.getJSON(), tickerRef.current);
      lastEmittedRef.current = md;
      onChangeRef.current(md);
    },
  });

  // Sync editable state if disabled prop changes
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  // Sync external markdown updates (live reload from disk, raw markdown toggle, AI diff acceptance)
  useEffect(() => {
    if (!editor) return;
    if (markdown === lastEmittedRef.current) return;
    lastEmittedRef.current = markdown;
    const html = markdownToEditorHtml(markdown, ticker);
    editor.commands.setContent(html, { emitUpdate: false });
  }, [editor, markdown, ticker]);

  const handleImageFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !editor) return;
    const uploaded = await uploadImageFile(file);
    if (uploaded) {
      editor.chain().focus().setImage({ src: uploaded.url, alt: uploaded.alt }).run();
    }
  };

  const slashCommands = useMemo<SlashCommandItem[]>(() => {
    const q = slashState.query.trim().toLowerCase();
    if (!q) return [...SLASH_COMMANDS];
    return SLASH_COMMANDS.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(q) ||
        cmd.keywords.toLowerCase().includes(q) ||
        cmd.id.includes(q)
    );
  }, [slashState.query]);

  const executeSlashCommand = useCallback(
    (cmdId: SlashCommandItem["id"]) => {
      if (!editor) return;
      editor.chain().focus().deleteRange({ from: slashState.from, to: slashState.to }).run();
      setSlashState((prev) => ({ ...prev, open: false }));

      switch (cmdId) {
        case "h2":
          editor.chain().focus().toggleHeading({ level: 2 }).run();
          break;
        case "h3":
          editor.chain().focus().toggleHeading({ level: 3 }).run();
          break;
        case "bullet":
          editor.chain().focus().toggleBulletList().run();
          break;
        case "ordered":
          editor.chain().focus().toggleOrderedList().run();
          break;
        case "table":
          editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
          break;
        case "quote":
          editor.chain().focus().toggleBlockquote().run();
          break;
        case "image":
          fileInputRef.current?.click();
          break;
        case "hr":
          editor.chain().focus().setHorizontalRule().run();
          break;
      }
    },
    [editor, slashState.from, slashState.to]
  );

  const clampedSlashIdx = Math.min(slashState.selectedIdx, Math.max(0, slashCommands.length - 1));

  const handleContainerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!slashState.open || slashCommands.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSlashState((prev) => ({
        ...prev,
        selectedIdx: Math.min(prev.selectedIdx + 1, slashCommands.length - 1),
      }));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSlashState((prev) => ({
        ...prev,
        selectedIdx: Math.max(prev.selectedIdx - 1, 0),
      }));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = slashCommands[clampedSlashIdx];
      if (target) executeSlashCommand(target.id);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setSlashState((prev) => ({ ...prev, open: false }));
    }
  };

  const inTable = editor ? editor.isActive("table") : false;

  const toolBtn = (active: boolean) =>
    [
      "h-7 px-1.5 rounded-[5px] inline-flex items-center justify-center gap-1 text-[11.5px] transition-colors cursor-pointer",
      active
        ? "bg-control-active text-primary border border-hairline"
        : "text-secondary hover:text-primary hover:bg-control border border-transparent",
      "disabled:opacity-40 disabled:cursor-not-allowed",
    ].join(" ");

  return (
    <div
      onKeyDown={handleContainerKeyDown}
      className={[
        "relative bg-surface border border-hairline rounded-[8px] focus-within:border-accent transition-colors",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* Hidden file picker for image upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        onChange={handleImageFilePicked}
        className="hidden"
      />

      {/* Compact fiscal.ai toolbar */}
      {!disabled && (
        <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5 border-b border-divider bg-rail rounded-t-[7px]">
          <div className="flex flex-wrap items-center gap-0.5">
            <button
              type="button"
              title="Overskrift 2"
              aria-label="Overskrift 2"
              disabled={!editor}
              onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
              className={toolBtn(Boolean(editor?.isActive("heading", { level: 2 })))}
            >
              <Heading2 className="h-3.5 w-3.5" strokeWidth={1.7} />
            </button>
            <button
              type="button"
              title="Overskrift 3"
              aria-label="Overskrift 3"
              disabled={!editor}
              onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}
              className={toolBtn(Boolean(editor?.isActive("heading", { level: 3 })))}
            >
              <Heading3 className="h-3.5 w-3.5" strokeWidth={1.7} />
            </button>

            <span className="h-4 w-[1px] bg-divider mx-1" aria-hidden="true" />

            <button
              type="button"
              title="Fet (⌘B)"
              aria-label="Fet"
              disabled={!editor}
              onClick={() => editor?.chain().focus().toggleBold().run()}
              className={toolBtn(Boolean(editor?.isActive("bold")))}
            >
              <Bold className="h-3.5 w-3.5" strokeWidth={1.8} />
            </button>
            <button
              type="button"
              title="Kursiv (⌘I)"
              aria-label="Kursiv"
              disabled={!editor}
              onClick={() => editor?.chain().focus().toggleItalic().run()}
              className={toolBtn(Boolean(editor?.isActive("italic")))}
            >
              <Italic className="h-3.5 w-3.5" strokeWidth={1.7} />
            </button>
            <button
              type="button"
              title="Inline-kode"
              aria-label="Inline-kode"
              disabled={!editor}
              onClick={() => editor?.chain().focus().toggleCode().run()}
              className={toolBtn(Boolean(editor?.isActive("code")))}
            >
              <Code className="h-3.5 w-3.5" strokeWidth={1.7} />
            </button>

            <span className="h-4 w-[1px] bg-divider mx-1" aria-hidden="true" />

            <button
              type="button"
              title="Punktliste"
              aria-label="Punktliste"
              disabled={!editor}
              onClick={() => editor?.chain().focus().toggleBulletList().run()}
              className={toolBtn(Boolean(editor?.isActive("bulletList")))}
            >
              <List className="h-3.5 w-3.5" strokeWidth={1.7} />
            </button>
            <button
              type="button"
              title="Nummerliste"
              aria-label="Nummerliste"
              disabled={!editor}
              onClick={() => editor?.chain().focus().toggleOrderedList().run()}
              className={toolBtn(Boolean(editor?.isActive("orderedList")))}
            >
              <ListOrdered className="h-3.5 w-3.5" strokeWidth={1.7} />
            </button>
            <button
              type="button"
              title="Sitat / Callout"
              aria-label="Sitat eller callout"
              disabled={!editor}
              onClick={() => editor?.chain().focus().toggleBlockquote().run()}
              className={toolBtn(Boolean(editor?.isActive("blockquote")))}
            >
              <Quote className="h-3.5 w-3.5" strokeWidth={1.7} />
            </button>

            <span className="h-4 w-[1px] bg-divider mx-1" aria-hidden="true" />

            <button
              type="button"
              title="Sett inn tabell (3×3)"
              aria-label="Sett inn tabell"
              disabled={!editor}
              onClick={() =>
                editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
              }
              className={toolBtn(inTable)}
            >
              <TableIcon className="h-3.5 w-3.5" strokeWidth={1.7} />
              <span className="hidden sm:inline">Tabell</span>
            </button>

            <button
              type="button"
              title="Last opp bilde (eller lim inn med ⌘V / dra-og-slipp)"
              aria-label="Last opp bilde"
              disabled={!editor || uploadingImage}
              onClick={() => fileInputRef.current?.click()}
              className={toolBtn(false)}
            >
              {uploadingImage ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-text" />
              ) : (
                <ImagePlus className="h-3.5 w-3.5" strokeWidth={1.7} />
              )}
              <span className="hidden sm:inline">Bilde</span>
            </button>

            {/* Contextual table manipulation controls */}
            {inTable && editor && (
              <>
                <span className="h-4 w-[1px] bg-divider mx-1" aria-hidden="true" />
                <button
                  type="button"
                  title="Legg til rad under"
                  onClick={() => editor.chain().focus().addRowAfter().run()}
                  className={toolBtn(false)}
                >
                  <Rows3 className="h-3.5 w-3.5" strokeWidth={1.7} />
                  <span>+Rad</span>
                </button>
                <button
                  type="button"
                  title="Legg til kolonne til høyre"
                  onClick={() => editor.chain().focus().addColumnAfter().run()}
                  className={toolBtn(false)}
                >
                  <Columns3 className="h-3.5 w-3.5" strokeWidth={1.7} />
                  <span>+Kol</span>
                </button>
                <button
                  type="button"
                  title="Fjern gjeldende rad"
                  onClick={() => editor.chain().focus().deleteRow().run()}
                  className={toolBtn(false)}
                >
                  <span>−Rad</span>
                </button>
                <button
                  type="button"
                  title="Fjern gjeldende kolonne"
                  onClick={() => editor.chain().focus().deleteColumn().run()}
                  className={toolBtn(false)}
                >
                  <span>−Kol</span>
                </button>
                <button
                  type="button"
                  title="Slett hele tabellen"
                  onClick={() => editor.chain().focus().deleteTable().run()}
                  className="h-7 px-1.5 rounded-[5px] inline-flex items-center justify-center text-negative hover:bg-negative-soft cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-1">
            <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-muted mr-1.5">
              <kbd className="kbd-chip">/</kbd>
              <span>blokker</span>
              <span>·</span>
              <kbd className="kbd-chip">⌘V</kbd>
              <span>bilde</span>
            </span>
            <button
              type="button"
              title="Angre (⌘Z)"
              aria-label="Angre"
              disabled={!editor || !editor.can().undo()}
              onClick={() => editor?.chain().focus().undo().run()}
              className={toolBtn(false)}
            >
              <Undo2 className="h-3.5 w-3.5" strokeWidth={1.7} />
            </button>
            <button
              type="button"
              title="Gjør om (⇧⌘Z)"
              aria-label="Gjør om"
              disabled={!editor || !editor.can().redo()}
              onClick={() => editor?.chain().focus().redo().run()}
              className={toolBtn(false)}
            >
              <Redo2 className="h-3.5 w-3.5" strokeWidth={1.7} />
            </button>
          </div>
        </div>
      )}

      {/* Editor surface */}
      <div className="relative">
        <EditorContent editor={editor} />

        {/* Slash (/) command palette */}
        {slashState.open && slashCommands.length > 0 && (
          <div
            role="listbox"
            aria-label="Sett inn blokk"
            className="absolute left-4 bottom-3 z-30 w-[260px] bg-surface border border-hairline rounded-[6px] shadow-xl overflow-hidden"
          >
            <div className="px-2.5 py-1.5 border-b border-divider bg-rail text-[10.5px] font-semibold uppercase tracking-[0.04em] text-muted">
              Sett inn blokk
            </div>
            <div className="py-1 max-h-[240px] overflow-y-auto">
              {slashCommands.map((cmd, idx) => {
                const Icon = cmd.icon;
                const active = idx === clampedSlashIdx;
                return (
                  <button
                    key={cmd.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseEnter={() => setSlashState((prev) => ({ ...prev, selectedIdx: idx }))}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      executeSlashCommand(cmd.id);
                    }}
                    className={`w-full px-2.5 py-1.5 flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                      active ? "bg-control-active text-primary" : "text-primary hover:bg-hover"
                    }`}
                  >
                    <Icon
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active ? "text-accent-text" : "text-secondary"
                      }`}
                      strokeWidth={1.7}
                    />
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-medium leading-tight">{cmd.label}</div>
                      <div className="text-[11px] text-muted truncate">{cmd.hint}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
