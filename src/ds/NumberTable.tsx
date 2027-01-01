/* A small plain table of counts (README components table): one named row each, one number per column. It scrolls in its
   own region, the first column and the column names stay in place. Where the region is narrow (a dialog, a phone) each
   row stands as its own block, every number under its column's name, so nothing scrolls sideways. */
import "./number-table.css";

export type NumberRow={label:string;values:number[]};

export function NumberTable({label,first,columns,rows}:{/** What the table holds, for screen readers. */label:string;/** Name of the first column. */first:string;columns:string[];rows:NumberRow[]}){
  return <div className="ds-numbers" role="region" aria-label={label} tabIndex={0}>
    <table>
      <thead><tr><th scope="col">{first}</th>{columns.map(column=><th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.label}><th scope="row">{row.label}</th>{row.values.map((value,i)=><td key={columns[i]} data-label={columns[i]}>{value.toLocaleString()}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}
