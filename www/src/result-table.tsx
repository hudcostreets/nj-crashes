import css from "./result-table.module.scss";
import { Result } from "@/src/api";
import TableContainer from "@mui/material/TableContainer";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TableCell from "@mui/material/TableCell";
import TableBody from "@mui/material/TableBody";
import * as React from "react";
import { keys, o2a } from "@rdub/base/objs";
import { fold } from "fp-ts/Either";
import TableFooter from "@mui/material/TableFooter";
import { DatePagination, Pagination } from "@/src/pagination";
import { Tooltip } from "./tooltip";
import { useNavigate } from "react-router-dom";

export type Props<Row = any> = {
    className?: string
    pagination?: Pagination | DatePagination
    /** Wider than the page's text column, when the window has room (for long rows) */
    wide?: boolean
}

export type Row = {
    key: string | number
} & Record<string, string | number>

/** A row's link (not shown as a column): clicking the row goes there; ⌘/Ctrl-click or middle-click opens a tab. */
export const ROW_HREF = '_href'
const HIDDEN_COLS = new Set(['key', ROW_HREF])

export function RowsTable(
    {
        rows,
        colTitles,
        className,
        pagination,
        wide,
    }: Props & {
        rows: Row[]
        colTitles?: Record<string, string>
    }) {
    const navigate = useNavigate()
    const onRowClick = (href: string) => (e: React.MouseEvent) => {
        // Links and controls inside the row keep their own clicks
        if ((e.target as HTMLElement).closest('a, button, input, select, label')) return
        if (window.getSelection()?.toString()) return  // selecting text, not clicking
        if (e.metaKey || e.ctrlKey || e.button === 1) window.open(href, '_blank')
        else navigate(href)
    }
    return (
        <TableContainer component={Paper} style={{ boxShadow: "none", }} className={`phone-bleed ${css.rowsTable} ${wide ? css.wide : ""} ${className || ""}`}>
            <Table stickyHeader sx={{minWidth: 450}} size={"small"} aria-label="simple table">
                <TableHead className={css.tableHead}>
                    <TableRow>{
                        keys(rows[0] ?? {}).map(
                            key =>
                                !HIDDEN_COLS.has(key) &&
                                <Tooltip title={colTitles?.[key]} key={key} arrow>
                                    <TableCell align="right" className={css.noselect} data-col={key}>{key}</TableCell>
                                </Tooltip>
                        )
                    }</TableRow>
                </TableHead>
                <TableBody>
                    {rows.map(row => {
                        const { key } = row
                        const href = row[ROW_HREF] as string | undefined
                        return (
                            <TableRow
                                key={key}
                                sx={{'&:last-child td, &:last-child th': {border: 0}}}
                                className={href ? css.linkRow : undefined}
                                onClick={href ? onRowClick(href) : undefined}
                                onAuxClick={href ? onRowClick(href) : undefined}
                            >{
                                o2a(row, (col, val) =>
                                    !HIDDEN_COLS.has(col) && <TableCell key={col} align="right" data-col={col}>{val}</TableCell>
                                )
                            }</TableRow>
                        )
                    })}
                </TableBody>
                {
                    pagination &&
                    <TableFooter>
                        <TableRow>
                            <TableCell colSpan={6}>{
                                ('before' in pagination)
                                    ? <DatePagination {...pagination} />
                                    : <Pagination {...pagination} />
                            }</TableCell>
                        </TableRow>
                    </TableFooter>
                }
            </Table>
        </TableContainer>
    )
}

export function ResultTable(
    { result, colTitles, className, pagination, wide, }: Props & {
        result: Result<Row>
        colTitles ? : Record<string, string>
    }
) {
    return fold(
        (err: Error) =>
            <div className={css.sqlError}>
                <h2>Error</h2>
                <pre>{err.message}</pre>
            </div>,
        (rows: Row[]) =>
            <RowsTable
                rows={rows}
                className={`${css.crashesTable} ${className || ""}`}
                colTitles={colTitles}
                pagination={pagination}
                wide={wide}
            />
    )(result)
}
