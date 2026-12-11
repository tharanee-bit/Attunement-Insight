const PROGRESS_STORAGE_KEY = 'attunementInsightClientProgress:v1';

function clearLegacyCoachProgress() {
  localStorage.removeItem('attunementInsightLegacyProgress:v1');
}

clearLegacyCoachProgress();

function createLocalProgressStore(normalizers = {}) {
  const progressStoreVersion = 3;
  const normalizeStoredAttempt =
    normalizers.normalizeStoredAttempt ||
    ((attempt) => ({
      ...attempt,
      percent:
        typeof attempt?.percent === 'number'
          ? attempt.percent
          : Number(attempt?.max_score)
            ? Number(attempt?.score || 0) / Number(attempt.max_score)
            : 0
    }));
  const normalizeStoredVariantClear =
    normalizers.normalizeStoredVariantClear ||
    ((variantClear) => variantClear || null);

  function readStore() {
    const storedValue = localStorage.getItem(PROGRESS_STORAGE_KEY);

    if (!storedValue) {
      return {
        version: progressStoreVersion,
        attempts: [],
        variant_clears: []
      };
    }

    try {
      const parsed = JSON.parse(storedValue);
      const attempts = Array.isArray(parsed?.attempts) ? parsed.attempts : [];
      const variantClears = Array.isArray(parsed?.variant_clears) ? parsed.variant_clears : [];

      return {
        version: progressStoreVersion,
        // Normalize on read so older browser history gains dual-track mastery without being rewritten.
        attempts: attempts
          .filter((attempt) => attempt && typeof attempt === 'object')
          .map((attempt) => normalizeStoredAttempt(attempt)),
        variant_clears: variantClears
          .map((variantClear) => normalizeStoredVariantClear(variantClear))
          .filter(Boolean)
      };
    } catch (error) {
      return {
        version: progressStoreVersion,
        attempts: [],
        variant_clears: []
      };
    }
  }

  function writeStore(store) {
    localStorage.setItem(
      PROGRESS_STORAGE_KEY,
      JSON.stringify({
        version: progressStoreVersion,
        attempts: Array.isArray(store?.attempts) ? store.attempts : [],
        variant_clears: Array.isArray(store?.variant_clears) ? store.variant_clears : []
      })
    );
  }

  return {
    readStore,
    writeStore,
    loadScenarioProgress(scenarioId) {
      return readStore().attempts
        .filter((attempt) => attempt.scenario_id === scenarioId)
        .sort((left, right) => new Date(right.completed_at) - new Date(left.completed_at));
    },
    loadAllScenarioRecentHistory(limit = 5) {
      return readStore().attempts
        .slice()
        .sort((left, right) => new Date(right.completed_at) - new Date(left.completed_at))
        .slice(0, limit);
    },
    loadVariantClears(scenarioId) {
      return readStore().variant_clears
        .filter((variantClear) => variantClear.scenario_id === scenarioId)
        .sort((left, right) => new Date(right.cleared_at) - new Date(left.cleared_at));
    },
    clearScenarioProgress(scenarioId) {
      if (!scenarioId) {
        return false;
      }

      const store = readStore();
      const nextAttempts = store.attempts.filter((attempt) => attempt.scenario_id !== scenarioId);
      const nextVariantClears = store.variant_clears.filter(
        (variantClear) => variantClear.scenario_id !== scenarioId
      );
      const didChange =
        nextAttempts.length !== store.attempts.length ||
        nextVariantClears.length !== store.variant_clears.length;

      if (!didChange) {
        return false;
      }

      store.attempts = nextAttempts;
      store.variant_clears = nextVariantClears;
      writeStore(store);
      return true;
    },
    recordCompletedAttempt(attempt) {
      const store = readStore();
      const alreadyRecorded = store.attempts.some(
        (entry) => entry.attempt_id === attempt.attempt_id
      );

      if (!alreadyRecorded) {
        store.attempts.push(attempt);
        writeStore(store);
      }

      return attempt;
    },
    recordVariantClear(variantClear) {
      const normalizedVariantClear = normalizeStoredVariantClear(variantClear);
      if (!normalizedVariantClear) {
        return {
          isNew: false,
          variantClear: null
        };
      }

      const store = readStore();
      const existingVariantClear = store.variant_clears.find(
        (entry) =>
          entry.scenario_id === normalizedVariantClear.scenario_id &&
          entry.variation_id === normalizedVariantClear.variation_id
      );

      if (existingVariantClear) {
        return {
          isNew: false,
          variantClear: existingVariantClear
        };
      }

      store.variant_clears.push(normalizedVariantClear);
      writeStore(store);

      return {
        isNew: true,
        variantClear: normalizedVariantClear
      };
    }
  };
}

function createProgressService(progressStore) {
  function getStartOfLocalWeek(dateLike) {
    const date = new Date(dateLike);
    const localDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    localDate.setDate(localDate.getDate() - localDate.getDay());
    localDate.setHours(0, 0, 0, 0);
    return localDate;
  }

  function getScenarioAttempts(scenarioId) {
    return progressStore.loadScenarioProgress(scenarioId);
  }

  function getPersonalBestAttempt(attempts) {
    if (!attempts.length) {
      return null;
    }

    return attempts.slice().sort((left, right) => {
      if (right.score !== left.score) {
        return right.score - left.score;
      }

      if (right.percent !== left.percent) {
        return right.percent - left.percent;
      }

      return new Date(right.completed_at) - new Date(left.completed_at);
    })[0];
  }

  function getTrendSummary(attempts) {
    if (attempts.length < 2) {
      return {
        direction: 'baseline',
        label: 'Building your baseline',
        detail: 'Complete another reflection on this scenario to show an improvement trend.'
      };
    }

    const recentAttempts = attempts.slice(0, Math.min(3, attempts.length));
    const previousAttempts = attempts.slice(
      recentAttempts.length,
      recentAttempts.length + recentAttempts.length
    );
    const recentAverage =
      recentAttempts.reduce((total, attempt) => total + attempt.percent, 0) / recentAttempts.length;
    const baselineAverage = previousAttempts.length
      ? previousAttempts.reduce((total, attempt) => total + attempt.percent, 0) /
        previousAttempts.length
      : attempts[1].percent;
    const delta = recentAverage - baselineAverage;

    if (delta > 0.03) {
      return {
        direction: 'up',
        label: 'Trending up',
        detail: `Recent reflections are averaging ${Math.round(delta * 100)} percentage points above your earlier baseline.`
      };
    }

    if (delta < -0.03) {
      return {
        direction: 'down',
        label: 'Needs a reset',
        detail: `Recent reflections are averaging ${Math.round(Math.abs(delta) * 100)} percentage points below your earlier baseline.`
      };
    }

    return {
      direction: 'steady',
      label: 'Holding steady',
      detail: 'Your recent reflections are staying in a similar scoring range.'
    };
  }

  function getScenarioProgressSummary(scenarioId) {
    const attempts = getScenarioAttempts(scenarioId);
    const personalBest = getPersonalBestAttempt(attempts);
    const latestAttempt = attempts[0] || null;
    const weekStart = getStartOfLocalWeek(new Date());
    const thisWeekAttempts = attempts.filter(
      (attempt) => new Date(attempt.completed_at) >= weekStart
    );
    const masteryTierHistory = attempts.slice(0, 5).map((attempt) => ({
      attempt_id: attempt.attempt_id,
      label: attempt.mastery_tier?.label || 'Unrated',
      completed_at: attempt.completed_at,
      percent: attempt.percent,
      domain_breakdown: attempt.domain_breakdown,
      domain_mastery: attempt.domain_mastery
    }));
    const recentAttempts = attempts.slice(0, 4);
    const previousBest = attempts.length > 1 ? getPersonalBestAttempt(attempts.slice(1)) : null;
    let lastResultType = 'benchmark';

    if (attempts.length > 1 && personalBest && latestAttempt) {
      if (
        !previousBest ||
        latestAttempt.score > previousBest.score ||
        (latestAttempt.score === previousBest.score &&
          latestAttempt.percent > previousBest.percent)
      ) {
        lastResultType = 'new_best';
      } else if (
        latestAttempt.score === personalBest.score &&
        latestAttempt.percent === personalBest.percent
      ) {
        lastResultType = 'matched_best';
      } else {
        lastResultType = 'below_best';
      }
    }

    return {
      scenario_id: scenarioId,
      attempts,
      latestAttempt,
      personalBest,
      previousBest,
      recentAttempts,
      thisWeekAttempts,
      thisWeekCount: thisWeekAttempts.length,
      masteryTierHistory,
      trend: getTrendSummary(attempts),
      attemptsCompleted: attempts.length,
      lastResultType
    };
  }

  function getAllScenarioProgressSummary(limit = 5) {
    return {
      recentAttempts: progressStore.loadAllScenarioRecentHistory(limit)
    };
  }

  function getStreakSummary() {
    const allAttempts = progressStore.loadAllScenarioRecentHistory(Number.POSITIVE_INFINITY);

    const toLocalDateKey = (isoString) => {
      const d = new Date(isoString);
      return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    };

    const sessionDays = new Set(
      allAttempts.map((a) => toLocalDateKey(a.completed_at))
    );

    const weekStart = getStartOfLocalWeek(new Date());
    const thisWeekTotal = allAttempts.filter(
      (a) => new Date(a.completed_at) >= weekStart
    ).length;

    let currentStreak = 0;
    const today = new Date();
    for (let offset = 0; offset <= 365; offset++) {
      const check = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
      const key = `${check.getFullYear()}-${check.getMonth()}-${check.getDate()}`;
      if (sessionDays.has(key)) {
        currentStreak++;
      } else if (offset === 0) {
        // Today has no session yet, so let yesterday keep the streak alive.
        continue;
      } else {
        break;
      }
    }

    return { currentStreak, thisWeekTotal };
  }

  return {
    loadScenarioProgress(scenarioId) {
      return getScenarioAttempts(scenarioId);
    },
    loadAllScenarioRecentHistory(limit = 5) {
      return progressStore.loadAllScenarioRecentHistory(limit);
    },
    loadVariantClears(scenarioId) {
      return progressStore.loadVariantClears(scenarioId);
    },
    clearScenarioProgress(scenarioId) {
      return progressStore.clearScenarioProgress(scenarioId);
    },
    recordCompletedAttempt(attempt) {
      return progressStore.recordCompletedAttempt(attempt);
    },
    recordVariantClear(variantClear) {
      return progressStore.recordVariantClear(variantClear);
    },
    getScenarioProgressSummary,
    getAllScenarioProgressSummary,
    getStreakSummary
  };
}

export {
  clearLegacyCoachProgress,
  createLocalProgressStore,
  createProgressService
};
