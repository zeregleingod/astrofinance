import { TestBed } from '@angular/core/testing';
import {
  CHART_VIEWS_STORAGE_KEY,
  ChartViews,
  DEFAULT_CHART_VIEWS,
  parseChartViews,
} from './chart-views';

describe('parseChartViews', () => {
  it('acepta lo que tiene buena forma', () => {
    expect(
      parseChartViews({
        trend: 'balance',
        categories: 'heatmap',
        heatScale: 'all',
        subcategories: 'stacked',
        subHeatScale: 'all',
      }),
    ).toEqual({
      trend: 'balance',
      categories: 'heatmap',
      heatScale: 'all',
      subcategories: 'stacked',
      subHeatScale: 'all',
    });
  });

  it('lo que no conoce se queda en el valor de siempre', () => {
    expect(parseChartViews({ trend: 'pie', categories: 3 })).toEqual(DEFAULT_CHART_VIEWS);
    expect(parseChartViews(null)).toEqual(DEFAULT_CHART_VIEWS);
    expect(parseChartViews('lines')).toEqual(DEFAULT_CHART_VIEWS);
  });
});

describe('ChartViews', () => {
  beforeEach(() => localStorage.removeItem(CHART_VIEWS_STORAGE_KEY));
  afterEach(() => localStorage.removeItem(CHART_VIEWS_STORAGE_KEY));

  it('empieza en líneas y recuerda lo elegido', () => {
    const views = TestBed.inject(ChartViews);
    expect(views.views()).toEqual(DEFAULT_CHART_VIEWS);
    views.set({ trend: 'columns' });
    expect(views.views().trend).toBe('columns');
    expect(JSON.parse(localStorage.getItem(CHART_VIEWS_STORAGE_KEY) ?? '{}')).toEqual({
      ...DEFAULT_CHART_VIEWS,
      trend: 'columns',
    });
  });

  it('lee lo guardado y descarta lo que no es JSON', () => {
    localStorage.setItem(CHART_VIEWS_STORAGE_KEY, '{"categories":"stacked"}');
    expect(TestBed.inject(ChartViews).views().categories).toBe('stacked');

    TestBed.resetTestingModule();
    localStorage.setItem(CHART_VIEWS_STORAGE_KEY, 'no es json');
    expect(TestBed.inject(ChartViews).views()).toEqual(DEFAULT_CHART_VIEWS);
  });
});
