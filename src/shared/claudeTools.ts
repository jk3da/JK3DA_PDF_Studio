// Claude-Steuerung (MCP): Tool-Katalog, den der lokale MCP-Server in
// tools/list ausliefert. Ausgeführt werden die Tools im Renderer
// (lib/claude/tools.ts), weil dort der Dokument-Zustand lebt.
//
// Beschreibungen bewusst auf Englisch: sie richten sich an das Modell.

export interface ClaudeToolDef {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }
}

const page = { type: 'integer', minimum: 1, description: '1-based page number.' }
const color = { type: 'string', description: 'Hex color like #e11d2a.' }

export const CLAUDE_INSTRUCTIONS = `You are controlling JK3DA PDF Studio, an offline PDF editor on the user's Windows PC. The user watches every change live in the app window.

Coordinates: all x/y/w/h are PDF points (1/72 inch) with the origin at the TOP-LEFT of the page, y growing downward, at zoom 1. A4 is about 595 x 842 pt. get_page_text(positions=true) and list_form_fields return positions in the same system, so you can place annotations right next to labels.

The app has tabs; all tools act on the ACTIVE document. Use list_documents / switch_document to work with other open PDFs.

Typical workflow:
1. get_document_info
2. list_form_fields - if the PDF has real form fields, fill them with fill_form_fields (preferred).
3. Otherwise (flat/scanned form) use get_page_text with positions and render_page to see the layout, then add_annotations with type "text" to write onto the page.
4. render_page again to visually verify your result.
5. save_document - without a path the user picks the file in a dialog. The original file is never overwritten.

Annotations stay editable in the app until saved; saving bakes them into the PDF. Redaction marks are only applied for real via apply_redactions, which asks the user to confirm.`

export const CLAUDE_TOOLS: ClaudeToolDef[] = [
  {
    name: 'get_document_info',
    title: 'Dokument-Info',
    description:
      'Returns the open document: name, path, page count, page sizes (pt), current page, unsaved changes, number of annotations and form fields.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'open_document',
    title: 'PDF öffnen',
    description:
      'Opens a PDF from an absolute file path in a new tab (or switches to its tab if it is already open). Other open documents and their unsaved changes stay untouched.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute path to a .pdf file.' }
      },
      required: ['path']
    }
  },
  {
    name: 'list_documents',
    title: 'Offene Dokumente',
    description: 'Lists all documents open in tabs: id, name, path, whether it is the active one, unsaved changes. All other tools work on the active document.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'switch_document',
    title: 'Dokument wechseln',
    description: 'Makes another open document (tab) the active one, by id from list_documents or by (part of) its file name.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string', description: 'File name or a unique part of it.' }
      }
    }
  },
  {
    name: 'get_page_text',
    title: 'Seitentext lesen',
    description:
      'Extracts the text of one page. With positions=true every line is prefixed with its box [x y w h] in top-left PDF points.',
    inputSchema: {
      type: 'object',
      properties: {
        page,
        positions: { type: 'boolean', description: 'Include line positions (default false).' }
      },
      required: ['page']
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'render_page',
    title: 'Seite ansehen',
    description:
      'Renders a page to a PNG image so you can see it, including current annotations and filled form values. Image pixels = PDF points * scale.',
    inputSchema: {
      type: 'object',
      properties: {
        page,
        scale: { type: 'number', minimum: 0.5, maximum: 3, description: 'Render scale, default 1.5.' },
        include_annotations: { type: 'boolean', description: 'Draw pending annotations (default true).' }
      },
      required: ['page']
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'list_form_fields',
    title: 'Formularfelder auflisten',
    description:
      'Lists all interactive form fields (AcroForm): name, kind (text/checkbox/dropdown/radio/optionlist), current value, options, read-only flag and widget positions (page, x, y, w, h).',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'fill_form_fields',
    title: 'Formular ausfüllen',
    description:
      'Fills form fields by exact field name. Text fields take strings, checkboxes booleans, dropdown/radio one of their options, optionlist an array of options. Optionally flattens the form afterwards (fields become static content, no longer editable).',
    inputSchema: {
      type: 'object',
      properties: {
        values: {
          type: 'object',
          description: 'Map of field name to value, e.g. {"Name": "Max Muster", "Zustimmung": true}.',
          additionalProperties: true
        },
        flatten: { type: 'boolean', description: 'Flatten the form after filling (default false).' }
      },
      required: ['values']
    }
  },
  {
    name: 'add_annotations',
    title: 'Anmerkungen hinzufügen',
    description:
      'Adds one or more annotations in a single undo step. Types: text (x,y = top-left of the text; text, font_size; optional w = box width in pt so long text wraps, bold, align left/center/right), note (sticky note at x,y with text), highlight/rect/ellipse/redact (x,y,w,h), line/arrow (x,y to x2,y2), stamp (x,y, text = label, optional w,h), signature (places the user\'s saved signature image at x,y with width w; signature_index picks which, default 0). Returns the new annotation ids.',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              type: {
                type: 'string',
                enum: ['text', 'note', 'highlight', 'rect', 'ellipse', 'redact', 'line', 'arrow', 'stamp', 'signature']
              },
              page,
              x: { type: 'number' },
              y: { type: 'number' },
              w: { type: 'number' },
              h: { type: 'number' },
              x2: { type: 'number' },
              y2: { type: 'number' },
              text: { type: 'string' },
              color,
              font_size: { type: 'number', description: 'Text size in pt (default 11).' },
              bold: { type: 'boolean', description: 'Text: bold.' },
              align: { type: 'string', enum: ['left', 'center', 'right'], description: 'Text: alignment inside the box (needs w).' },
              stroke_width: { type: 'number' },
              opacity: { type: 'number', minimum: 0, maximum: 1 },
              signature_index: { type: 'integer', minimum: 0 }
            },
            required: ['type', 'page', 'x', 'y']
          }
        }
      },
      required: ['items']
    }
  },
  {
    name: 'list_annotations',
    title: 'Anmerkungen auflisten',
    description: 'Lists the current (not yet saved) annotations with id, type, page and geometry.',
    inputSchema: { type: 'object', properties: { page: { ...page, description: 'Only this page (optional).' } } },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'remove_annotations',
    title: 'Anmerkungen entfernen',
    description: 'Removes annotations by id.',
    inputSchema: {
      type: 'object',
      properties: { ids: { type: 'array', items: { type: 'string' }, minItems: 1 } },
      required: ['ids']
    }
  },
  {
    name: 'undo',
    title: 'Rückgängig',
    description: 'Undoes the last annotation change (same as Ctrl+Z).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'go_to_page',
    title: 'Zu Seite springen',
    description: 'Scrolls the app view to a page so the user sees what you are working on.',
    inputSchema: { type: 'object', properties: { page }, required: ['page'] }
  },
  {
    name: 'apply_redactions',
    title: 'Schwärzungen anwenden',
    description:
      'Permanently applies all redaction marks (content underneath is removed, affected pages are rasterized). The user must confirm in a dialog; returns whether it was applied.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { destructiveHint: true }
  },
  {
    name: 'save_document',
    title: 'Speichern unter',
    description:
      'Bakes annotations into the PDF and saves a copy. Without path the user picks the target in a "Save as" dialog (recommended). With an absolute path the file is written directly; existing files are only replaced with overwrite=true, and the originally opened file is never overwritten. Refuses while unapplied redaction marks exist.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute target path ending in .pdf (optional).' },
        overwrite: { type: 'boolean', description: 'Allow replacing an existing file (never the original).' }
      }
    }
  }
]

/**
 * Nur für das eingebaute Seitenfenster (nicht für externe Clients wie Claude
 * Desktop): persönliche Erinnerungen des Nutzers, lokal in seinem Windows-Profil.
 */
export const PANEL_TOOLS: ClaudeToolDef[] = [
  {
    name: 'remember',
    title: 'Merken',
    description:
      'Saves a short note about the user for future chats (e.g. name, address, preferred formats). Only call this when the user asked you to remember something or agreed when you offered. Never store passwords, PINs, TANs or similar secrets. One fact per call, max 500 characters.',
    inputSchema: {
      type: 'object',
      properties: { note: { type: 'string', description: 'The fact to remember, in the user’s language.' } },
      required: ['note']
    }
  },
  {
    name: 'forget',
    title: 'Vergessen',
    description: 'Deletes a saved note by its id (shown in the system prompt as [id]). Use when the user says something is outdated or asks you to forget it.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }
  }
]
