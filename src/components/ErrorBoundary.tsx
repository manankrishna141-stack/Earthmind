import React, { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = { hasError: false };

  public static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('EarthMind UI Error:', error, info);
  }

  private handleReload = () => {
    this.setState({ hasError: false });
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F6FAF5] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#DCE6DA] rounded-2xl p-8 text-center">
            <h1 className="text-xl font-semibold text-[#1A241B] mb-2">
              Something went wrong
            </h1>
            <p className="text-sm text-[#4A5A4C] mb-6">
              Please reload the page to continue using EarthMind.
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-[#1F6E3E] text-white font-medium hover:bg-[#185730] transition-colors cursor-pointer"
            >
              Reload EarthMind
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
