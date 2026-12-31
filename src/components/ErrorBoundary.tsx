import { AlertTriangle } from 'lucide-react';
import { Button } from './ui/button';
import React, { Component, ReactNode } from 'react';
import { PROJECT_ISSUES_URL } from '../constants/project';
import { logger } from '../services/logger';
import { i18n } from '../i18n';

interface Props {
  children: ReactNode;
  variant?: 'app' | 'view';
  resetKeys?: ReadonlyArray<unknown>;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: React.ErrorInfo | null;
  showDetails: boolean;
  copied: boolean;
}

const areResetKeysEqual = (
  a: ReadonlyArray<unknown> | undefined,
  b: ReadonlyArray<unknown> | undefined,
): boolean => {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
};

const getLocalizedStrings = (variant: 'app' | 'view') => {
  const isZh = (i18n.resolvedLanguage || i18n.language || navigator.language || '').startsWith('zh');
  const t = (key: string, fallback: string) => {
    const translated = i18n.t(`errors:errorBoundary.${key}`, { defaultValue: fallback });
    return translated === `errorBoundary.${key}` ? fallback : translated;
  };
  return {
    title: variant === 'view'
      ? t('viewTitle', isZh ? '工作区显示出错' : 'Workspace display error')
      : t('title', isZh ? '应用加载出错' : 'Application Error'),
    description: variant === 'view'
      ? t('viewDescription', isZh ? '当前视图遇到了意外错误。顶部导航栏和您的数据未受影响。' : 'This view encountered an unexpected error. Your navigation bar and data are unaffected.')
      : t('description', isZh ? '应用遇到了问题。请查看下方错误详情或将问题反馈给我们。' : 'Sorry, the application encountered an issue. Please see the error details below or report the issue to us.'),
    tryAgain: t('tryAgain', isZh ? '重试' : 'Try Again'),
    reload: t('reload', isZh ? '重新加载页面' : 'Reload Page'),
    reportIssue: t('reportIssue', isZh ? '在 GitHub 上反馈问题' : 'Report Issue on GitHub'),
    showDetails: t('showDetails', isZh ? '显示技术详情' : 'Show technical details'),
    hideDetails: t('hideDetails', isZh ? '隐藏技术详情' : 'Hide technical details'),
    errorDetails: t('errorDetails', isZh ? '错误详情' : 'Error Details'),
    stackTrace: t('stackTrace', isZh ? '堆栈跟踪' : 'Stack Trace'),
    componentStack: t('componentStack', isZh ? '组件堆栈' : 'Component Stack'),
    noStackTrace: t('noStackTrace', isZh ? '暂无可用堆栈跟踪' : 'No stack trace available'),
    browserHint: t('browserHint', isZh ? '建议使用的浏览器：' : 'Recommended browsers:'),
    copyError: t('copyError', isZh ? '复制错误信息' : 'Copy Error Info'),
    copied: t('copied', isZh ? '已复制！' : 'Copied!'),
  };
};

export class ErrorBoundary extends Component<Props, State> {
  private copiedTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null, showDetails: false, copied: false };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error, errorInfo: null, showDetails: false, copied: false };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    logger.errorFromError('ui.errorBoundary', 'Caught error', error, { message: error.message, componentStack: errorInfo.componentStack });
    this.setState({ error, errorInfo });
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && !areResetKeysEqual(prevProps.resetKeys, this.props.resetKeys)) {
      this.resetBoundary();
    }
  }

  componentWillUnmount() {
    if (this.copiedTimer) {
      clearTimeout(this.copiedTimer);
      this.copiedTimer = null;
    }
  }

  resetBoundary = () => {
    this.props.onReset?.();
    this.setState({ hasError: false, error: null, errorInfo: null, showDetails: false, copied: false });
  };

  handleReload = () => {
    window.location.reload();
  };

  handleReportIssue = () => {
    window.open(PROJECT_ISSUES_URL, '_blank', 'noopener,noreferrer');
  };

  handleToggleDetails = () => {
    this.setState(prev => ({ showDetails: !prev.showDetails }));
  };

  handleCopyError = async () => {
    const { error, errorInfo } = this.state;
    const errorText = [
      'Error: ' + (error?.message || String(error)),
      '',
      'Stack Trace:',
      error?.stack || '',
      '',
      'Component Stack:',
      errorInfo?.componentStack || '',
    ].join('\n');

    try {
      await navigator.clipboard.writeText(errorText);
      this.setState({ copied: true });
      if (this.copiedTimer) clearTimeout(this.copiedTimer);
      this.copiedTimer = setTimeout(() => {
        this.setState({ copied: false });
        this.copiedTimer = null;
      }, 2000);
    } catch (e) {
      logger.errorFromError('ui.errorBoundary', 'Failed to copy', e);
    }
  };

  render() {
    if (this.state.hasError) {
      const variant = this.props.variant ?? 'app';
      const strings = getLocalizedStrings(variant);
      const { error, errorInfo, showDetails, copied } = this.state;
      const containerClass = variant === 'view'
        ? 'flex min-h-[24rem] items-center justify-center p-4'
        : 'min-h-screen bg-background flex items-center justify-center p-4';

      return (
        <div role="alert" className={containerClass}>
          <div className="max-w-lg w-full bg-card dark:bg-card rounded-lg border border-border shadow-lg p-6">
            <div className="text-center">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive" aria-hidden="true">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <h1 className="text-xl font-bold text-foreground dark:text-foreground mb-2">
                {strings.title}
              </h1>
              <p className="text-muted-foreground dark:text-muted-foreground mb-4">
                {strings.description}
              </p>

              {error && (
                <div className="mb-4 p-3 bg-muted dark:bg-muted/40 rounded text-left">
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-sm font-semibold text-muted-foreground dark:text-muted-foreground">
                      {strings.errorDetails}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={this.handleCopyError}
                    >
                      {copied ? strings.copied : strings.copyError}
                    </Button>
                  </div>
                  <p className="text-sm text-muted-foreground dark:text-muted-foreground font-mono break-words">
                    {error?.message || error?.toString() || String(error)}
                  </p>
                </div>
              )}

              <div className="mb-4">
                <Button
                  onClick={this.handleToggleDetails}
                  aria-expanded={showDetails}
                  variant="ghost"
                  className="text-sm text-primary dark:text-primary hover:text-muted-foreground dark:hover:text-muted-foreground underline"
                >
                  {showDetails ? strings.hideDetails : strings.showDetails}
                </Button>
                {showDetails && (
                  <div className="mt-2 p-3 bg-muted dark:bg-muted/40 rounded text-left overflow-auto max-h-64">
                    <p className="text-xs font-semibold text-foreground dark:text-muted-foreground mb-2">
                      {strings.stackTrace}:
                    </p>
                    <pre className="text-xs text-muted-foreground dark:text-muted-foreground font-mono whitespace-pre-wrap">
                      {error?.stack || strings.noStackTrace}
                    </pre>
                    {errorInfo?.componentStack && (
                      <>
                        <p className="text-xs font-semibold text-foreground dark:text-muted-foreground mt-3 mb-2">
                          {strings.componentStack}:
                        </p>
                        <pre className="text-xs text-muted-foreground dark:text-muted-foreground font-mono whitespace-pre-wrap">
                          {errorInfo.componentStack}
                        </pre>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                {variant === 'view' && (
                  <Button onClick={this.resetBoundary} className="w-full">
                    {strings.tryAgain}
                  </Button>
                )}
                <Button
                  onClick={this.handleReload}
                  variant={variant === 'view' ? 'outline' : 'default'}
                  className="w-full"
                >
                  {strings.reload}
                </Button>
                <Button
                  onClick={this.handleReportIssue}
                  variant="ghost"
                  className="w-full"
                >
                  {strings.reportIssue}
                </Button>
              </div>

              {variant === 'app' && (
                <div className="mt-4 text-xs text-muted-foreground dark:text-muted-foreground">
                  <p>{strings.browserHint}</p>
                  <p>Chrome 80+ / Firefox 75+ / Safari 13+ / Edge 80+</p>
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
