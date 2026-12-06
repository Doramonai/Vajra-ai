import React, { useEffect, useRef } from 'react';
import * as d3 from 'd3';

interface LatencyChartProps {
  data: { time: Date; value: number }[];
  width?: number;
  height?: number;
}

export const LatencyChart: React.FC<LatencyChartProps> = ({ data, width = 600, height = 200 }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!svgRef.current || data.length === 0) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const margin = { top: 20, right: 30, bottom: 30, left: 40 };
    const chartWidth = width - margin.left - margin.right;
    const chartHeight = height - margin.top - margin.bottom;

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3
      .scaleTime()
      .domain(d3.extent(data, (d) => d.time) as [Date, Date])
      .range([0, chartWidth]);

    const y = d3
      .scaleLinear()
      .domain([0, d3.max(data, (d) => d.value) || 1000])
      .range([chartHeight, 0]);

    const line = d3
      .line<{ time: Date; value: number }>()
      .x((d) => x(d.time))
      .y((d) => y(d.value))
      .curve(d3.curveMonotoneX);

    // Grid lines
    g.append('g')
      .attr('class', 'grid')
      .attr('transform', `translate(0,${chartHeight})`)
      .call(d3.axisBottom(x).ticks(5).tickSize(-chartHeight).tickFormat(() => ''))
      .style('stroke', '#1e293b')
      .style('stroke-opacity', 0.2);

    g.append('g')
      .attr('class', 'grid')
      .call(d3.axisLeft(y).ticks(5).tickSize(-chartWidth).tickFormat(() => ''))
      .style('stroke', '#1e293b')
      .style('stroke-opacity', 0.2);

    // Axes
    g.append('g')
      .attr('transform', `translate(0,${chartHeight})`)
      .call(d3.axisBottom(x).ticks(5))
      .style('color', '#64748b')
      .style('font-size', '10px');

    g.append('g')
      .call(d3.axisLeft(y).ticks(5))
      .style('color', '#64748b')
      .style('font-size', '10px');

    // Gradient for line
    const gradient = svg
      .append('defs')
      .append('linearGradient')
      .attr('id', 'latency-gradient')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');

    gradient.append('stop').attr('offset', '0%').attr('stop-color', '#06b6d4').attr('stop-opacity', 0.8);
    gradient.append('stop').attr('offset', '100%').attr('stop-color', '#06b6d4').attr('stop-opacity', 0.1);

    // Area path
    const area = d3
      .area<{ time: Date; value: number }>()
      .x((d) => x(d.time))
      .y0(chartHeight)
      .y1((d) => y(d.value))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(data)
      .attr('fill', 'url(#latency-gradient)')
      .attr('d', area);

    // Line path
    g.append('path')
      .datum(data)
      .attr('fill', 'none')
      .attr('stroke', '#06b6d4')
      .attr('stroke-width', 2)
      .attr('d', line);

    // Interactive dots
    g.selectAll('.dot')
      .data(data)
      .enter()
      .append('circle')
      .attr('class', 'dot')
      .attr('cx', (d) => x(d.time))
      .attr('cy', (d) => y(d.value))
      .attr('r', 3)
      .attr('fill', '#06b6d4')
      .attr('stroke', '#08090C')
      .attr('stroke-width', 1);

  }, [data, width, height]);

  return (
    <div className="w-full bg-[#08090C] rounded-xl p-2 overflow-hidden border border-slate-800/50">
      <svg ref={svgRef} width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" />
    </div>
  );
};
