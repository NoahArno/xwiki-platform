/*
 * See the NOTICE file distributed with this work for additional
 * information regarding copyright ownership.
 *
 * This is free software; you can redistribute it and/or modify it
 * under the terms of the GNU Lesser General Public License as
 * published by the Free Software Foundation; either version 2.1 of
 * the License, or (at your option) any later version.
 *
 * This software is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public
 * License along with this software; if not, write to the Free
 * Software Foundation, Inc., 51 Franklin St, Fifth Floor, Boston, MA
 * 02110-1301 USA, or see the FSF site: http://www.fsf.org.
 */
package org.xwiki.oa.sync.internal.excel;

import java.io.IOException;
import java.io.InputStream;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

import javax.inject.Singleton;

import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.apache.poi.ss.util.NumberToTextConverter;
import org.xwiki.component.annotation.Component;

/**
 * 解析科技外包用户 Excel：只读第一个 sheet，第 1 行是表头，
 * 从 B 列取 {@code staff_id}，从表头为 {@code name} 或 {@code 姓名} 的列取姓名，其余列全部忽略。
 * <p>
 * 没有姓名列时不报错（只记一条警告），导入行为与之前一致；姓名单元格为空则跳过该人的姓名。
 * <p>
 * 行级问题不中断解析：非法行记入错误/警告，其余行照常返回。
 *
 * @version $Id$
 */
@Component(roles = OutsourcingExcelParser.class)
@Singleton
public class OutsourcingExcelParser
{
    /**
     * {@code staff_id} 所在列（0-based）：B 列。
     */
    public static final int STAFF_ID_COLUMN = 1;

    /**
     * 表头行号（0-based）：第 1 行。
     */
    public static final int HEADER_ROW_INDEX = 0;

    /**
     * 姓名列表头的可接受写法（忽略大小写与首尾空白）。
     */
    private static final Set<String> NAME_HEADERS = Set.of("name", "姓名");

    /**
     * 工号最大长度。255 是一个刻意收紧的上限（xwikidoc 的 {@code XWD_NAME}/{@code XWD_FULLNAME}
     * 实际上限是 768），用于尽早拦下明显异常的输入，而不是数据库的硬限制。
     */
    private static final int MAX_STAFF_ID_LENGTH = 255;

    /**
     * XWiki 文档名中会导致嵌套空间或引用异常的字符，外加各类 Unicode 空格分隔符
     * （{@code \p{Zs}} 覆盖 {@code strip()} 去不掉的不换行空格 U+00A0 等，
     * {@code \p{Zl}}/{@code \p{Zp}} 覆盖行/段分隔符 U+2028/U+2029）。
     */
    private static final Pattern ILLEGAL_STAFF_ID = Pattern.compile("[.\\\\/:*?\"<>|\\s\\p{Zs}\\p{Zl}\\p{Zp}]");

    /**
     * @param input the uploaded workbook content
     * @return the parsed staff ids plus row-level errors and warnings
     * @throws IOException if the content is not a readable workbook, or has no sheet at all
     */
    public OutsourcingExcelParseResult parse(InputStream input) throws IOException
    {
        OutsourcingExcelParseResult result = new OutsourcingExcelParseResult();
        try (Workbook workbook = openWorkbook(input)) {
            if (workbook.getNumberOfSheets() == 0) {
                throw new IOException("Excel 文件没有任何 sheet");
            }
            Sheet sheet = workbook.getSheetAt(0);
            DataFormatter formatter = new DataFormatter();
            int nameColumn = findNameColumn(sheet, formatter);
            if (nameColumn < 0) {
                result.getWarnings().add("未找到 name/姓名 列，本次不导入姓名");
            }
            Set<String> seen = new LinkedHashSet<>();
            for (int rowIndex = HEADER_ROW_INDEX + 1; rowIndex <= sheet.getLastRowNum(); rowIndex++) {
                parseRow(sheet.getRow(rowIndex), rowIndex, formatter, nameColumn, seen, result);
            }
        } catch (IOException e) {
            throw e;
        } catch (RuntimeException e) {
            // workbook 打开**之后**的 POI 读取仍可能抛 unchecked（POIXMLException /
            // IllegalStateException / close() 异常等），必须同样转成 IOException，
            // 否则上游"文件级失败"的分支抓不到 → 500 且不落 FAILURE 记录
            throw new IOException("解析 Excel 内容失败: " + e.getMessage(), e);
        }
        return result;
    }

    /**
     * 打开工作簿，并把 POI 对非法输入抛出的 unchecked 异常统一转成 {@link IOException}。
     * <p>
     * POI 对用户可上传的坏文件抛的是 {@code RuntimeException} 子类（空文件 →
     * {@code EmptyFileException}、非 Office 文件 → {@code NotOfficeXmlFileException}），
     * 若不转换，上游按"文件级失败"处理的分支（400 + FAILURE 同步记录）就抓不到，只会变成 500。
     */
    private Workbook openWorkbook(InputStream input) throws IOException
    {
        try {
            return WorkbookFactory.create(input);
        } catch (RuntimeException e) {
            throw new IOException("无法解析 Excel 文件: " + e.getMessage(), e);
        }
    }

    private void parseRow(Row row, int rowIndex, DataFormatter formatter, int nameColumn, Set<String> seen,
        OutsourcingExcelParseResult result)
    {
        if (row == null) {
            return;
        }

        String staffId;
        try {
            if (isBlankRow(row, formatter)) {
                return;
            }
            staffId = normalize(readStaffId(row.getCell(STAFF_ID_COLUMN), formatter));
        } catch (Exception e) {
            result.getErrors().add("第 " + displayRow(rowIndex) + " 行读取失败: " + e.getMessage());
            return;
        }

        if (staffId.isEmpty()) {
            result.getErrors().add("第 " + displayRow(rowIndex) + " 行 staff_id 为空");
            return;
        }
        if (staffId.length() > MAX_STAFF_ID_LENGTH) {
            result.getErrors().add("第 " + displayRow(rowIndex) + " 行 staff_id 过长: "
                + staffId.length() + " 字符");
            return;
        }
        if (ILLEGAL_STAFF_ID.matcher(staffId).find()) {
            result.getErrors().add("第 " + displayRow(rowIndex) + " 行 staff_id 含非法字符: " + staffId);
            return;
        }
        if (!seen.add(staffId)) {
            result.getWarnings().add("第 " + displayRow(rowIndex) + " 行 staff_id 重复，已跳过: " + staffId);
            return;
        }
        result.add(staffId, nameColumn < 0 ? "" : readName(row.getCell(nameColumn), formatter));
    }

    /**
     * 按表头定位姓名列，支持 {@code name} 与 {@code 姓名} 两种写法。
     *
     * @param sheet the first sheet
     * @param formatter the cell formatter
     * @return the 0-based name column index, or {@code -1} when the sheet has no such column
     */
    private int findNameColumn(Sheet sheet, DataFormatter formatter)
    {
        Row header = sheet.getRow(HEADER_ROW_INDEX);
        if (header == null) {
            return -1;
        }
        for (int column = 0; column < header.getLastCellNum(); column++) {
            Cell cell = header.getCell(column);
            if (cell == null) {
                continue;
            }
            String text = formatter.formatCellValue(cell).strip().toLowerCase(Locale.ROOT);
            if (NAME_HEADERS.contains(text)) {
                return column;
            }
        }
        return -1;
    }

    /**
     * 读取姓名单元格。姓名是辅助信息：公式/错误值等取不到的情况按空处理，不因此让整行失败。
     *
     * @param cell the name cell (may be {@code null})
     * @param formatter the cell formatter
     * @return the normalized name, never {@code null}
     */
    private String readName(Cell cell, DataFormatter formatter)
    {
        if (cell == null) {
            return "";
        }
        CellType type = cell.getCellType();
        if (type == CellType.FORMULA || type == CellType.ERROR || type == CellType.BOOLEAN) {
            return "";
        }
        return normalize(formatter.formatCellValue(cell));
    }

    /**
     * 按单元格类型取工号。
     * <p>
     * 不能用 {@code DataFormatter} 一把梭：它按单元格**显示格式**渲染，会把语义完全不同的单元格
     * 伪装成"看起来合法"的工号并被静默接受，例如千分位格式的数字 10086 → {@code "10,086"}、
     * 日期格式 → {@code "2026-01-02"}、无缓存值的公式 → 公式文本。
     * 因此：公式与日期格式直接判为坏行；数值型取与格式无关的原始数值文本；其余才交给格式化器。
     *
     * @param cell the B-column cell (may be {@code null})
     * @param formatter the cell formatter
     * @return the raw staff id text
     */
    private String readStaffId(Cell cell, DataFormatter formatter)
    {
        if (cell == null) {
            return "";
        }
        CellType type = cell.getCellType();
        if (type == CellType.FORMULA) {
            throw new IllegalArgumentException("staff_id 单元格是公式，无法确定取值");
        }
        if (type == CellType.ERROR) {
            throw new IllegalArgumentException("staff_id 单元格是错误值，无法确定取值");
        }
        if (type == CellType.BOOLEAN) {
            throw new IllegalArgumentException("staff_id 单元格是布尔值，无法确定取值");
        }
        if (type == CellType.NUMERIC) {
            if (DateUtil.isCellDateFormatted(cell)) {
                throw new IllegalArgumentException("staff_id 单元格是日期格式，无法确定取值");
            }
            double value = cell.getNumericCellValue();
            String text = NumberToTextConverter.toText(value);
            // NumberToTextConverter 模仿 Excel，只输出 15 位有效数字（javadoc:
            // "No more than 15 significant figures are output"），16 位以上的数值工号会被
            // 静默四舍五入成另一个工号。这里回读比对，丢精度就拒绝，避免"静默建错号"。
            if (Double.parseDouble(text) != value) {
                throw new IllegalArgumentException(
                    "staff_id 数值超过 Excel 可精确表示的 15 位有效数字，精度已丢失，请把该列设为文本格式");
            }
            // 数值型必须是纯数字：否则负数、小数、科学计数法（1e21 → "1E+21"）都会
            // 伪装成"看起来合法"的工号被静默建号
            if (!text.matches("[0-9]+")) {
                throw new IllegalArgumentException("staff_id 数值必须是正整数，实际渲染为: " + text);
            }
            return text;
        }
        return formatter.formatCellValue(cell);
    }

    /**
     * 去掉首尾的空白与 Unicode 空格分隔符。{@code strip()} 按 {@code Character.isWhitespace}
     * 处理（覆盖 U+2028 行分隔符 / U+2029 段分隔符），但去不掉不换行空格 U+00A0 这类
     * {@code \p{Zs}}；从 Word/邮件粘贴过来的表格常带这类首尾空白，不清理会让本可修复的行
     * 变成错误行。只裁首尾，**内部**的空格仍然交给非法字符集拦截。
     *
     * @param raw the raw cell text
     * @return the text with leading and trailing whitespace stripped
     */
    private String normalize(String raw)
    {
        return raw.strip().replaceAll("^\\p{Zs}+|\\p{Zs}+$", "");
    }

    private boolean isBlankRow(Row row, DataFormatter formatter)
    {
        for (int column = Math.max(0, row.getFirstCellNum()); column < row.getLastCellNum(); column++) {
            Cell cell = row.getCell(column);
            if (cell != null && !normalize(formatter.formatCellValue(cell)).isEmpty()) {
                return false;
            }
        }
        return true;
    }

    private int displayRow(int rowIndex)
    {
        return rowIndex + 1;
    }
}
