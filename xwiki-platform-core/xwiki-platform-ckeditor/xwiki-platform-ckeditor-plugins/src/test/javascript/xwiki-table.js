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
define(['ckeditor', 'xwiki-table'], function(CKEDITOR) {
  describe('XWiki Table Plugin for CKEditor', function() {
    var assertReplaceMarginAutoWithAlign = function(attributes, expectedHTML) {
      var table = new CKEDITOR.htmlParser.element('table', attributes);
      CKEDITOR.plugins.xwikiTable.replaceMarginAutoWithAlign(table);
      expect(table.getOuterHtml()).toBe(expectedHTML);
    };

    it('converts margin:auto style to align attribute', function() {
      assertReplaceMarginAutoWithAlign({}, '<table></table>');
      assertReplaceMarginAutoWithAlign({'style': 'color: red;'}, '<table style="color: red;"></table>');
      assertReplaceMarginAutoWithAlign({'style': 'margin-left: auto'}, '<table style="" align="right"></table>');
      assertReplaceMarginAutoWithAlign({'style': 'margin-right: auto'}, '<table style="" align="left"></table>');
      assertReplaceMarginAutoWithAlign({'style': 'margin-left: auto; color: red; margin-right: auto'},
        '<table style="color:red" align="center"></table>');
      assertReplaceMarginAutoWithAlign({'style': 'margin: auto'},
        '<table style="margin-top:auto; margin-bottom:auto" align="center"></table>');
      assertReplaceMarginAutoWithAlign({'style': 'margin: 1em auto'},
        '<table style="margin-top:1em; margin-bottom:1em" align="center"></table>');
      assertReplaceMarginAutoWithAlign({'style': 'margin: 1em auto 6px'},
        '<table style="margin-top:1em; margin-bottom:6px" align="center"></table>');
      assertReplaceMarginAutoWithAlign({'style': 'margin: 1em auto 3% 0'},
        '<table style="margin-top:1em; margin-bottom:3%; margin-left:0" align="left"></table>');
      assertReplaceMarginAutoWithAlign({'style': 'margin: 1em 6px 3% auto'},
        '<table style="margin-top:1em; margin-right:6px; margin-bottom:3%" align="right"></table>');
    });

    var assertReplaceAlignWithMarginAuto = function(attributes, expectedHTML) {
      var table = new CKEDITOR.htmlParser.element('table', attributes);
      CKEDITOR.plugins.xwikiTable.replaceAlignWithMarginAuto(table);
      expect(table.getOuterHtml()).toBe(expectedHTML);
    };

    it('converts align attribute to margin:auto style', function() {
      assertReplaceAlignWithMarginAuto({}, '<table></table>');
      assertReplaceAlignWithMarginAuto({'align': 'top'}, '<table align="top"></table>');
      assertReplaceAlignWithMarginAuto({'align': 'left'}, '<table style="margin-right:auto"></table>');
      assertReplaceAlignWithMarginAuto({'align': 'right', 'style': 'color: red'},
        '<table style="color:red; margin-left:auto"></table>');
      assertReplaceAlignWithMarginAuto({'align': 'center'},
        '<table style="margin-left:auto; margin-right:auto"></table>');
      assertReplaceAlignWithMarginAuto({'align': 'center', 'style': 'margin-top: 1em; margin-bottom: 3%'},
        '<table style="margin:1em auto 3%"></table>');
      assertReplaceAlignWithMarginAuto({'align': 'center', 'style': 'margin: 0'},
        '<table style="margin:0 auto"></table>');
    });

    //
    // Merging the rows of a table pasted from outside the editor
    //

    var pasteRows = function(tableHTML, pastedHTML, rowIndex, columnIndex) {
      var container = document.createElement('div');
      container.innerHTML = tableHTML;
      var table = container.querySelector('table');
      var rows = CKEDITOR.plugins.xwikiTable.parsePastedTable(pastedHTML, document);
      CKEDITOR.plugins.xwikiTable.insertRows(table, table.rows[rowIndex], columnIndex, rows);
      return table;
    };

    var getCellTexts = function(table) {
      return Array.prototype.map.call(table.rows, function(row) {
        return Array.prototype.map.call(row.cells, function(cell) {
          return cell.textContent.trim();
        });
      });
    };

    var twoByThreeTable = '<table><tbody>' +
      '<tr><td>r1c1</td><td>r1c2</td></tr>' +
      '<tr><td>r2c1</td><td>r2c2</td></tr>' +
      '<tr><td>r3c1</td><td>r3c2</td></tr>' +
      '</tbody></table>';

    var fourByTwoTable = '<table><tbody>' +
      '<tr><td>X1</td><td>Y1</td></tr>' +
      '<tr><td>X2</td><td>Y2</td></tr>' +
      '<tr><td>X3</td><td>Y3</td></tr>' +
      '<tr><td>X4</td><td>Y4</td></tr>' +
      '</tbody></table>';

    it('inserts the rows of the pasted table below the row where the paste happens', function() {
      var table = pasteRows(twoByThreeTable, fourByTwoTable, 1, 0);
      expect(getCellTexts(table)).toEqual([
        ['r1c1', 'r1c2'],
        ['r2c1', 'r2c2'],
        ['X1', 'Y1'],
        ['X2', 'Y2'],
        ['X3', 'Y3'],
        ['X4', 'Y4'],
        ['r3c1', 'r3c2']
      ]);
    });

    it('extends the table with empty columns when the pasted cells go past the right edge', function() {
      // The pasted cells start at column 2 and the table has 2 columns, so the table is extended with a 3rd column.
      var table = pasteRows(twoByThreeTable, fourByTwoTable, 1, 1);
      expect(getCellTexts(table)).toEqual([
        ['r1c1', 'r1c2', ''],
        ['r2c1', 'r2c2', ''],
        ['', 'X1', 'Y1'],
        ['', 'X2', 'Y2'],
        ['', 'X3', 'Y3'],
        ['', 'X4', 'Y4'],
        ['r3c1', 'r3c2', '']
      ]);
    });

    it('pads the pasted rows that are narrower than the table', function() {
      var table = pasteRows(twoByThreeTable, '<table><tbody>' +
        '<tr><td>X1</td><td>Y1</td></tr>' +
        '<tr><td>X2</td></tr>' +
        '</tbody></table>', 1, 0);
      expect(getCellTexts(table)).toEqual([
        ['r1c1', 'r1c2'],
        ['r2c1', 'r2c2'],
        ['X1', 'Y1'],
        ['X2', ''],
        ['r3c1', 'r3c2']
      ]);
    });

    it('keeps the attributes of the pasted cells', function() {
      var table = pasteRows(twoByThreeTable, '<table><tbody>' +
        '<tr><td style="background-color:red" class="xl65">X1</td><td>Y1</td></tr>' +
        '<tr><td style="background-color:red" class="xl65">X2</td><td>Y2</td></tr>' +
        '</tbody></table>', 1, 0);
      var insertedCell = table.rows[2].cells[0];
      expect(insertedCell.getAttribute('class')).toBe('xl65');
      expect(insertedCell.style.backgroundColor).toBe('red');
    });

    it('parses the tab separated values when there is no table to paste', function() {
      var rows = CKEDITOR.plugins.xwikiTable.parseTabSeparatedValues('X1\tY1\nX2\tY2\n', document);
      expect(rows.length).toBe(2);
      expect(rows[0].cells.length).toBe(2);
      expect(rows[1].cells[0].children[0].nodeValue).toBe('X2');
    });

    it('ignores the plain text that doesn\'t look like a spreadsheet selection', function() {
      expect(CKEDITOR.plugins.xwikiTable.parseTabSeparatedValues('hello world', document)).toBe(null);
      expect(CKEDITOR.plugins.xwikiTable.parseTabSeparatedValues('one\tline', document)).toBe(null);
    });

    it('ignores the pasted HTML that doesn\'t contain a table', function() {
      expect(CKEDITOR.plugins.xwikiTable.parsePastedTable('<p>hello</p>', document)).toBe(null);
    });
  });
});
