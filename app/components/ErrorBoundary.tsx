"use client";

import React from "react";

type Props = {
  fallbackTitle?: string;
  children: React.ReactNode;
};

type State = {
  hasError: boolean;
};

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch() {
    // Error details intentionally withheld from client UI
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="error-panel" role="alert">
          <strong>{this.props.fallbackTitle || "Display could not be rendered"}</strong>
          <span>An unexpected rendering error occurred. Please reset the view and retry.</span>
          <button type="button" onClick={() => this.setState({ hasError: false })}>
            Retry view ↻
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
