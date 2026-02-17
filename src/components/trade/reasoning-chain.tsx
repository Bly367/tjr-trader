"use client";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { ReasoningStep } from "@/types/trade";

interface ReasoningChainProps {
  steps: ReasoningStep[];
  loading?: boolean;
  totalScore?: number;
}

export function ReasoningChain({ steps, loading, totalScore }: ReasoningChainProps) {
  if (loading) {
    return (
      <div className="space-y-3">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div
            key={i}
            className="h-16 rounded-lg bg-muted/50 animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (steps.length === 0) {
    return null;
  }

  const passedCount = steps.filter((s) => s.passed).length;
  const allPassed = passedCount === steps.length;

  return (
    <div className="space-y-4">
      {/* Score Summary */}
      {totalScore !== undefined && (
        <div className="flex items-center gap-4 p-4 rounded-lg bg-muted/30">
          <div className="flex-1">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium">Confluence Score</span>
              <span
                className={`text-sm font-bold ${
                  totalScore >= 70
                    ? "text-green-500"
                    : totalScore >= 50
                      ? "text-yellow-500"
                      : "text-red-500"
                }`}
              >
                {totalScore}/100
              </span>
            </div>
            <Progress
              value={totalScore}
              className="h-2"
            />
          </div>
          <Badge
            variant={totalScore >= 70 ? "default" : "destructive"}
            className="shrink-0"
          >
            {totalScore >= 70 ? "TRADEABLE" : "NO TRADE"}
          </Badge>
        </div>
      )}

      {/* Checklist Summary */}
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="text-green-500 font-medium">{passedCount} passed</span>
        <span>/</span>
        <span>{steps.length} checks</span>
        {allPassed && (
          <Badge variant="outline" className="ml-2 text-green-500 border-green-500/50">
            All Clear
          </Badge>
        )}
      </div>

      {/* Reasoning Steps */}
      <div className="space-y-2">
        {steps.map((step, index) => (
          <Card
            key={index}
            className={`transition-colors ${
              step.passed
                ? "border-green-500/20 bg-green-500/5"
                : "border-red-500/20 bg-red-500/5"
            }`}
          >
            <CardContent className="p-4">
              <div className="flex items-start gap-3">
                {/* Status Icon */}
                <div
                  className={`mt-0.5 shrink-0 flex h-5 w-5 items-center justify-center rounded-full ${
                    step.passed
                      ? "bg-green-500/20 text-green-500"
                      : "bg-red-500/20 text-red-500"
                  }`}
                >
                  {step.passed ? (
                    <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" strokeWidth={3} stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                    </svg>
                  ) : (
                    <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" strokeWidth={3} stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                    </svg>
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <h4 className="text-sm font-semibold">{step.step}</h4>
                    <Badge
                      variant={step.passed ? "outline" : "destructive"}
                      className="text-[10px] px-1.5"
                    >
                      {step.passed ? "PASS" : "FAIL"}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {step.description}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
