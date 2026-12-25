



import { useT } from '../i18n/useT';
import React, { useState, useCallback, createContext, useContext, ReactNode, useMemo, useRef, useEffect } from 'react';
import { Toast, ToastType, type ToastAction, type ToastOptions } from '../components/ui/Toast';
import * as ToastPrimitive from '@radix-ui/react-toast';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';

interface ToastState {
  message: string;
  type: ToastType;
  duration?: number;
  action?: ToastAction;
  key: number;
}

interface ConfirmState {
  isOpen: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  type?: 'danger' | 'warning' | 'info';
}

interface DialogContextValue {
  toast: (message: string, type?: ToastType, options?: ToastOptions) => void;
  confirm: (title: string, message: string, options?: {
    confirmText?: string;
    cancelText?: string;
    type?: 'danger' | 'warning' | 'info';
    signal?: AbortSignal;
  }) => Promise<boolean>;
}

const DialogContext = createContext<DialogContextValue | null>(null);

export const useOptionalDialog = (): DialogContextValue | null => useContext(DialogContext);

export const useDialog = (): DialogContextValue => {
  const context = useContext(DialogContext);
  if (!context) {
    throw new Error('useDialog must be used within a DialogProvider');
  }
  return context;
};

interface DialogProviderProps {
  children: ReactNode;
}

export const DialogProvider: React.FC<DialogProviderProps> = ({ children }) => {
    const t = useT('app');
  const [toastState, setToastState] = useState<ToastState | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>({
    isOpen: false,
    title: '',
    message: '',
    confirmText: undefined,
    cancelText: undefined,
    type: 'warning',
  });

  const pendingResolveRef = useRef<((value: boolean) => void) | null>(null);
  const pendingCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    pendingCleanupRef.current?.();
    pendingCleanupRef.current = null;
    pendingResolveRef.current?.(false);
    pendingResolveRef.current = null;
  }, []);

  const toast = useCallback((message: string, type: ToastType = 'info', options?: ToastOptions) => {
    setToastState({ message, type, duration: options?.duration, action: options?.action, key: Date.now() });
  }, []);

  const closeToast = useCallback(() => {
    setToastState(null);
  }, []);

  const confirm = useCallback((
    title: string,
    message: string,
    options?: {
      confirmText?: string;
      cancelText?: string;
      type?: 'danger' | 'warning' | 'info';
      signal?: AbortSignal;
    }
  ): Promise<boolean> => {
    if (options?.signal?.aborted) {
      return Promise.resolve(false);
    }

    // Cancel any pending confirm so its awaiter does not hang.
    pendingCleanupRef.current?.();
    pendingCleanupRef.current = null;
    pendingResolveRef.current?.(false);
    pendingResolveRef.current = null;

    return new Promise((resolve) => {
      pendingResolveRef.current = resolve;
      const signal = options?.signal;
      if (signal) {
        const handleAbort = () => {
          if (pendingResolveRef.current !== resolve) return;
          pendingCleanupRef.current = null;
          pendingResolveRef.current = null;
          resolve(false);
          setConfirmState((prev) => ({ ...prev, isOpen: false }));
        };
        signal.addEventListener('abort', handleAbort, { once: true });
        pendingCleanupRef.current = () => {
          signal.removeEventListener('abort', handleAbort);
        };
      }
      setConfirmState({
        isOpen: true,
        title,
        message,
        confirmText: options?.confirmText,
        cancelText: options?.cancelText,
        type: options?.type || 'warning',
      });
    });
  }, []);

  const handleConfirm = useCallback(() => {
    pendingCleanupRef.current?.();
    pendingCleanupRef.current = null;
    pendingResolveRef.current?.(true);
    pendingResolveRef.current = null;
    setConfirmState((prev) => ({ ...prev, isOpen: false }));
  }, []);

  const handleCancel = useCallback(() => {
    pendingCleanupRef.current?.();
    pendingCleanupRef.current = null;
    pendingResolveRef.current?.(false);
    pendingResolveRef.current = null;
    setConfirmState((prev) => ({ ...prev, isOpen: false }));
  }, []);

  const value = useMemo<DialogContextValue>(() => ({
    toast,
    confirm,
  }), [toast, confirm]);

  return (
    <ToastPrimitive.Provider swipeDirection="right">
      <DialogContext.Provider value={value}>
        {children}
        {toastState && (
          <Toast
            key={toastState.key}
            message={toastState.message}
            type={toastState.type}
            duration={toastState.duration}
            action={toastState.action}
            closeLabel={t('useDialog.close')}
            onClose={closeToast}
          />
        )}
        <ConfirmDialog
          isOpen={confirmState.isOpen}
          title={confirmState.title}
          message={confirmState.message}
          confirmText={confirmState.confirmText ?? (t('useDialog.confirm'))}
          cancelText={confirmState.cancelText ?? (t('useDialog.cancel'))}
          type={confirmState.type}
          onConfirm={handleConfirm}
          onCancel={handleCancel}
        />
      </DialogContext.Provider>
      <ToastPrimitive.Viewport className="pointer-events-none fixed inset-0 z-[100] flex flex-col items-end gap-2 p-4" />
    </ToastPrimitive.Provider>
  );
};