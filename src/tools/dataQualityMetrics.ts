import { DataQualityMetrics, DetailedColumnProfile } from '../types';

const average = (scores: number[]) => (scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : 100);

/** Share of non-NULL values across all columns. */
function completeness(profiles: DetailedColumnProfile[]): number {
    const total = profiles.reduce((sum, p) => sum + p.totalRows, 0);
    const nulls = profiles.reduce((sum, p) => sum + p.nullCount, 0);
    return total > 0 ? ((total - nulls) / total) * 100 : 100;
}

/** Per column: many distinct values score high, many duplicates score low. */
function consistency(profiles: DetailedColumnProfile[]): number {
    return average(
        profiles.map((p) => {
            const uniqueRatio = p.totalRows > 0 ? (p.distinctCount ?? 0) / p.totalRows : 1;
            return uniqueRatio > 0.9 ? 100 : uniqueRatio > 0.5 ? 80 : 60;
        })
    );
}

/** Per column: recognised string patterns and a non-negative, moderate numeric spread score high. */
function validity(profiles: DetailedColumnProfile[]): number {
    return average(
        profiles.map((p) => {
            if (p.stringStats && p.stringStats.patternMatches.length > 0) return 90;
            if (p.numericStats) {
                const { min, avg, stdDev } = p.numericStats;
                return min >= 0 && avg > 0 && stdDev / avg < 2 ? 100 : 80;
            }
            return 85;
        })
    );
}

function qualityIssues(m: Omit<DataQualityMetrics, 'issues' | 'overallScore'>): string[] {
    const issues: string[] = [];
    if (m.completenessScore < 90) {
        issues.push(`Low data completeness (${m.completenessScore.toFixed(1)}%). Consider handling missing values.`);
    }
    if (m.consistencyScore < 80) {
        issues.push(`Low data consistency (${m.consistencyScore.toFixed(1)}%). Review duplicate values and data standardization.`);
    }
    if (m.validityScore < 85) {
        issues.push(`Data validity concerns (${m.validityScore.toFixed(1)}%). Review data type constraints and patterns.`);
    }
    return issues.length > 0 ? issues : ['No significant data quality issues detected.'];
}

/**
 * Scores completeness (non-NULL share), consistency (distinct ratio per column) and validity
 * (recognised patterns, numeric spread) from column profiles; overall = 40/30/30 weighted.
 */
export function computeQualityMetrics(columnProfiles: DetailedColumnProfile[]): DataQualityMetrics {
    const scores = {
        completenessScore: completeness(columnProfiles),
        consistencyScore: consistency(columnProfiles),
        validityScore: validity(columnProfiles),
    };
    return {
        overallScore: scores.completenessScore * 0.4 + scores.consistencyScore * 0.3 + scores.validityScore * 0.3,
        ...scores,
        issues: qualityIssues(scores),
    };
}
