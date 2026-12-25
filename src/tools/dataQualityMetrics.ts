import { DataQualityMetrics, DetailedColumnProfile } from '../types';

/**
 * Scores completeness (non-NULL share), consistency (distinct ratio per column) and validity
 * (recognised patterns, numeric spread) from column profiles; overall = 40/30/30 weighted.
 */
export function computeQualityMetrics(columnProfiles: DetailedColumnProfile[]): DataQualityMetrics {
    const qualityMetrics: DataQualityMetrics = {
        overallScore: 0,
        completenessScore: 0,
        consistencyScore: 0,
        validityScore: 0,
        issues: [],
    };

    // Completeness: percentage of non-null values across all columns
    let totalValues = 0;
    let nullValues = 0;
    for (const profile of columnProfiles) {
        totalValues += profile.totalRows;
        nullValues += profile.nullCount;
    }
    qualityMetrics.completenessScore =
        totalValues > 0 ? ((totalValues - nullValues) / totalValues) * 100 : 100;

    // Consistency: check for duplicate values and uniformity
    let consistencyScoreSum = 0;
    let consistencyColumns = 0;
    for (const profile of columnProfiles) {
        // High cardinality indicates good consistency for identifiers
        // Low cardinality with many duplicates indicates potential issues
        const uniqueRatio = profile.totalRows > 0 ? profile.distinctCount / profile.totalRows : 1;
        if (uniqueRatio > 0.9) {
            consistencyScoreSum += 100;
        } else if (uniqueRatio > 0.5) {
            consistencyScoreSum += 80;
        } else {
            consistencyScoreSum += 60;
        }
        consistencyColumns++;
    }
    qualityMetrics.consistencyScore =
        consistencyColumns > 0 ? consistencyScoreSum / consistencyColumns : 100;

    // Validity: check for data type consistency and pattern violations
    let validityScoreSum = 0;
    let validityColumns = 0;
    for (const profile of columnProfiles) {
        if (profile.stringStats && profile.stringStats.patternMatches.length > 0) {
            // String columns with recognized patterns are generally valid
            validityScoreSum += 90;
        } else if (profile.numericStats) {
            // Numeric columns with reasonable distribution
            const stats = profile.numericStats;
            if (stats.min >= 0 && stats.avg > 0 && stats.stdDev / stats.avg < 2) {
                validityScoreSum += 100;
            } else {
                validityScoreSum += 80;
            }
        } else {
            validityScoreSum += 85;
        }
        validityColumns++;
    }
    qualityMetrics.validityScore =
        validityColumns > 0 ? validityScoreSum / validityColumns : 100;

    // Overall score (weighted average)
    qualityMetrics.overallScore =
        qualityMetrics.completenessScore * 0.4 +
        qualityMetrics.consistencyScore * 0.3 +
        qualityMetrics.validityScore * 0.3;

    // Generate issues based on scores
    if (qualityMetrics.completenessScore < 90) {
        qualityMetrics.issues.push(
            `Low data completeness (${qualityMetrics.completenessScore.toFixed(1)}%). Consider handling missing values.`
        );
    }
    if (qualityMetrics.consistencyScore < 80) {
        qualityMetrics.issues.push(
            `Low data consistency (${qualityMetrics.consistencyScore.toFixed(1)}%). Review duplicate values and data standardization.`
        );
    }
    if (qualityMetrics.validityScore < 85) {
        qualityMetrics.issues.push(
            `Data validity concerns (${qualityMetrics.validityScore.toFixed(1)}%). Review data type constraints and patterns.`
        );
    }
    if (qualityMetrics.issues.length === 0) {
        qualityMetrics.issues.push('No significant data quality issues detected.');
    }

    return qualityMetrics;
}
