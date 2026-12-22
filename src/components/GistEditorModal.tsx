



import { useT } from '../i18n/useT';
import { Alert, AlertDescription, AlertTitle } from './ui/alert';
import { Textarea } from './ui/textarea';
import { Input } from './ui/input';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import { Modal } from './Modal';
import type { Gist } from '../types';
import type { GistCreateInput, GistSubmitResult, GistUpdateInput } from '../features/gists/hooks/useGistActions';
import { createSecureId } from '../utils/cryptoRandom';

interface EditableFile {
  id: string;
  originalFilename?: string;
  filename: string;
  content: string;
  deleted?: boolean;
}

interface GistEditorModalProps {
  gist: Gist | null;
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (input: GistCreateInput | GistUpdateInput) => Promise<GistSubmitResult>;
}

/**
 * Generates a unique client-side identifier for an editable Gist file.
 *
 * @returns A cryptographically secure unique identifier string.
 */
const generateFileId = (): string => createSecureId();

const createEmptyFile = (): EditableFile => ({
  id: generateFileId(),
  filename: 'snippet.txt',
  content: '',
});

export const GistEditorModal: React.FC<GistEditorModalProps> = ({ gist, isOpen, onClose, onSubmit }) => {
  const t = useT('gists');
  const [description, setDescription] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [files, setFiles] = useState<EditableFile[]>([createEmptyFile()]);
  const [isSaving, setIsSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [touchedFields, setTouchedFields] = useState<Set<string>>(() => new Set());
  const fieldRefs = useRef<Map<string, HTMLInputElement | HTMLTextAreaElement>>(new Map());

  useEffect(() => {
    if (!isOpen) return;
    setDescription(gist?.description || '');
    setIsPublic(gist?.public ?? false);
    const nextFiles = Object.values(gist?.files || {}).map(file => ({
      id: generateFileId(),
      originalFilename: file.filename,
      filename: file.filename,
      content: file.content || '',
    }));
    setFiles(nextFiles.length > 0 ? nextFiles : [createEmptyFile()]);
    setSubmitError(null);
    setHasAttemptedSubmit(false);
    setTouchedFields(new Set());
  }, [gist, isOpen]);

  const visibleFiles = useMemo(() => files.filter(file => !file.deleted), [files]);
  const duplicateFilenames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const file of visibleFiles) {
      const trimmed = file.filename.trim();
      if (!trimmed) continue;
      counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
    }
    const duplicates = new Set<string>();
    for (const [name, count] of counts) {
      if (count > 1) duplicates.add(name);
    }
    return duplicates;
  }, [visibleFiles]);
  const hasDuplicateFilenames = duplicateFilenames.size > 0;

  const markTouched = (fieldKey: string) => {
    setTouchedFields(prev => {
      if (prev.has(fieldKey)) return prev;
      const next = new Set(prev);
      next.add(fieldKey);
      return next;
    });
  };

  const setFieldRef = (fieldKey: string) => (node: HTMLInputElement | HTMLTextAreaElement | null) => {
    if (node) {
      fieldRefs.current.set(fieldKey, node);
    } else {
      fieldRefs.current.delete(fieldKey);
    }
  };

  const updateFile = (id: string, updates: Partial<EditableFile>) => {
    setFiles(prev => prev.map(file => file.id === id ? { ...file, ...updates } : file));
  };

  const removeFile = (id: string) => {
    setFiles(prev => {
      const target = prev.find(file => file.id === id);
      if (!target?.originalFilename) {
        return prev.filter(file => file.id !== id);
      }
      return prev.map(file => file.id === id ? { ...file, deleted: true } : file);
    });
  };

  const findFirstInvalidFieldKey = (): string | null => {
    for (const file of visibleFiles) {
      const trimmed = file.filename.trim();
      if (!trimmed || duplicateFilenames.has(trimmed)) {
        return `name:${file.id}`;
      }
      if (file.content.length === 0) {
        return `content:${file.id}`;
      }
    }
    return null;
  };

  const handleSubmit = async () => {
    if (isSaving) return;
    setSubmitError(null);
    const firstInvalidKey = findFirstInvalidFieldKey();
    if (visibleFiles.length === 0 || firstInvalidKey) {
      setHasAttemptedSubmit(true);
      if (firstInvalidKey) {
        fieldRefs.current.get(firstInvalidKey)?.focus();
      }
      return;
    }
    setIsSaving(true);
    try {
      const result = gist
        ? await onSubmit({
            description,
            files: files.map(file => ({
              filename: file.filename.trim(),
              previousFilename: file.originalFilename,
              content: file.content,
              deleted: file.deleted,
            })),
          })
        : await onSubmit({
            description,
            public: isPublic,
            files: visibleFiles.map(file => ({
              filename: file.filename.trim(),
              content: file.content,
            })),
          });
      if (result.ok) {
        onClose();
      } else {
        setSubmitError(result.error);
      }
    } catch (error) {
      const fallback = gist
        ? t('gistEditorModal.failed-to-update-gist')
        : t('gistEditorModal.failed-to-create-gist');
      setSubmitError(error instanceof Error && error.message ? error.message : fallback);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={gist ? t('gistEditorModal.edit-gist') : t('gistEditorModal.new-gist')}
      maxWidth="max-w-4xl"
    >
      <div className="space-y-5">
        {submitError && (
          <Alert variant="destructive" role="alert">
            <AlertCircle className="h-4 w-4" />
            <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5">
                <AlertTitle>
                  {gist ? t('gistEditorModal.failed-to-update-gist') : t('gistEditorModal.failed-to-create-gist')}
                </AlertTitle>
                <AlertDescription>{submitError}</AlertDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSubmit}
                disabled={isSaving}
                className="shrink-0"
              >
                {t('gistEditorModal.retry')}
              </Button>
            </div>
          </Alert>
        )}

        <div className="space-y-2">
          <label htmlFor="gist-description" className="text-sm font-medium text-foreground dark:text-foreground">
            {t('gistEditorModal.description')}
          </label>
          <Input
            id="gist-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className="w-full rounded-lg border border-border bg-card px-3 py-2 text-foreground outline-none transition-colors focus:border-primary dark:border-border dark:bg-muted/40 dark:text-foreground"
            placeholder={t('gistEditorModal.what-is-this-gist-for')}
          />
        </div>

        {!gist && (
          <div className="flex items-center gap-3 text-sm text-muted-foreground dark:text-muted-foreground">
            <Checkbox id="gist-public" aria-label={t('gistEditorModal.public-gist')} checked={isPublic} onCheckedChange={(checked) => setIsPublic(checked === true)} />
            <label htmlFor="gist-public" className="cursor-pointer text-left">
              {t('gistEditorModal.public-gist')}
            </label>
          </div>
        )}

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-sm font-medium text-foreground dark:text-foreground">{t('gistEditorModal.files')}</div>
            {hasDuplicateFilenames && (
              <div className="text-xs text-destructive">
                {t('gistEditorModal.filenames-must-be-unique')}
              </div>
            )}
            <Button
              type="button"
              onClick={() => setFiles(prev => [...prev, createEmptyFile()])}
              className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted dark:border-border dark:bg-muted/40 dark:text-muted-foreground dark:hover:bg-accent"
            >
              <Plus className="h-4 w-4" />
              {t('gistEditorModal.add-file')}
            </Button>
          </div>

          {visibleFiles.map((file, index) => {
            const nameKey = `name:${file.id}`;
            const contentKey = `content:${file.id}`;
            const trimmedName = file.filename.trim();
            const isNameEmpty = trimmedName.length === 0;
            const isNameDuplicate = !isNameEmpty && duplicateFilenames.has(trimmedName);
            const showNameError = (hasAttemptedSubmit || touchedFields.has(nameKey)) && (isNameEmpty || isNameDuplicate);
            const showContentError = (hasAttemptedSubmit || touchedFields.has(contentKey)) && file.content.length === 0;
            const nameErrorId = `gist-file-name-error-${file.id}`;
            const contentErrorId = `gist-file-content-error-${file.id}`;

            return (
              <div key={file.id} className="space-y-2 rounded-lg border border-border bg-muted p-3 dark:border-border dark:bg-card/[0.03]">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Input
                      ref={setFieldRef(nameKey)}
                      id={`gist-file-name-${file.id}`}
                      aria-label={t('gistEditorModal.filename-v1', { v1: index + 1 })}
                      aria-invalid={showNameError || undefined}
                      aria-describedby={showNameError ? nameErrorId : undefined}
                      value={file.filename}
                      onChange={(event) => {
                        markTouched(nameKey);
                        updateFile(file.id, { filename: event.target.value });
                      }}
                      onBlur={() => markTouched(nameKey)}
                      className="min-w-0 flex-1 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-primary dark:border-border dark:bg-muted/40 dark:text-foreground"
                      placeholder={`file-${index + 1}.txt`}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => removeFile(file.id)}
                      disabled={visibleFiles.length === 1}
                      className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40 dark:text-muted-foreground"
                      title={t('gistEditorModal.delete-file')}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  {showNameError && (
                    <p id={nameErrorId} className="text-xs text-destructive">
                      {isNameEmpty
                        ? t('gistEditorModal.filename-required')
                        : t('gistEditorModal.filenames-must-be-unique')}
                    </p>
                  )}
                </div>
                <div className="space-y-1">
                  <Textarea
                    ref={setFieldRef(contentKey)}
                    id={`gist-file-content-${file.id}`}
                    aria-label={t('gistEditorModal.file-content-v1', { v1: index + 1 })}
                    aria-invalid={showContentError || undefined}
                    aria-describedby={showContentError ? contentErrorId : undefined}
                    value={file.content}
                    onChange={(event) => {
                      markTouched(contentKey);
                      updateFile(file.id, { content: event.target.value });
                    }}
                    onBlur={() => markTouched(contentKey)}
                    rows={8}
                    className="w-full resize-y rounded-lg border border-border bg-card px-3 py-2 font-mono text-sm text-foreground outline-none focus:border-primary dark:border-border dark:bg-muted/40 dark:text-foreground"
                    placeholder={t('gistEditorModal.enter-file-content')}
                  />
                  {showContentError && (
                    <p id={contentErrorId} className="text-xs text-destructive">
                      {t('gistEditorModal.file-content-required')}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex justify-end gap-3">
          <Button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border bg-card px-4 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted dark:border-border dark:bg-muted/40 dark:text-muted-foreground dark:hover:bg-accent"
          >
            {t('gistEditorModal.cancel')}
          </Button>
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={isSaving}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSaving ? t('gistEditorModal.saving') : t('gistEditorModal.save')}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
