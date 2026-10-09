import { Component, type ErrorInfo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';

import { EmptyState } from './EmptyState';

interface State {
  error: Error | null;
}

/** Last-resort screen if a render crashes: offer a retry instead of a white screen. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled render error', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <View style={styles.wrap}>
        <EmptyState
          tone="error"
          icon="alert-circle-outline"
          title={t('common.errorTitle')}
          message={this.state.error.message}
          actionLabel={t('common.retry')}
          onAction={() => this.setState({ error: null })}
        />
      </View>
    );
  }
}

const styles = StyleSheet.create({ wrap: { flex: 1, justifyContent: 'center' } });
