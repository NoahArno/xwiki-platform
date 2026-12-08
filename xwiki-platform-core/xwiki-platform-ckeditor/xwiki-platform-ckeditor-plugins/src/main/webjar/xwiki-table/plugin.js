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
(function() {
  'use strict';
  CKEDITOR.plugins.add('xwiki-table', {
    requires: 'table,xwiki-localization',
    init: function(editor) {
      // The table plugin is using the deprecated align attribute for various reasons. See
      // https://dev.ckeditor.com/ticket/3762 . We could overwrite the table dialog to use the margin:auto style but it
      // won't fix the tables that are pasted. XWiki has a HTML cleaning filter on the server side that handles the
      // align attribute, but it converts it to the float style which doesn't work for tables. This means the alignment
      // can be lost for pasted tables. To overcome this issues we added support for replacing the align attribute with
      // the margin:auto style.
      // CKEDITOR-73: CKEditor is not center-aligning table that's copied from a Word file where it is center-aligned
      var alignWithMarginAuto = !editor.config.tableUseAlignAttribute;

      // Filter the editor input.
      var dataFilter = editor.dataProcessor && editor.dataProcessor.dataFilter;
      if (dataFilter && alignWithMarginAuto) {
        dataFilter.addRules(replaceMarginAutoWithAlign, {priority: 5});
      }

      // Filter the editor output.
      var htmlFilter = editor.dataProcessor && editor.dataProcessor.htmlFilter;
      if (htmlFilter && alignWithMarginAuto) {
        htmlFilter.addRules(replaceAlignWithMarginAuto, {priority: 14, applyToAll: true});
      }

      // Merge the rows of a table pasted from outside the editor into the table where the paste happens.
      pasteTableRows.addListener(editor);
    }
  });

  //
  // Enhance the table dialog.
  //

  CKEDITOR.on('dialogDefinition', function(event) {
    // Make sure we affect only the editors that load this plugin.
    if (!event.editor.plugins['xwiki-table']) {
      return;
    }

    // Take the dialog window name and its definition from the event data.
    var dialogName = event.data.name;
    var dialogDefinition = event.data.definition;
    if (dialogName === 'table') {
      enhanceTableDialog(dialogDefinition, event.editor);
    }
  });

  var enhanceTableDialog = function(dialogDefinition, editor) {
    var infoTab = dialogDefinition.getContents('info');
    // Reset the default values.
    ['txtBorder', 'txtWidth', 'txtCellSpace', 'txtCellPad'].forEach(function(fieldId) {
      delete infoTab.get(fieldId)['default'];
    });
    // Set a new default for the Headers value.
    infoTab.get( 'selHeaders' )[ 'default' ] = 'row';
    // Create a warning message for the accessibility without headers.
    const warningMessage = document.createElement('span');
    warningMessage.classList.add('box', 'warningmessage');
    warningMessage.textContent = editor.localization.get('xwiki-table.header.accessibilityWarning');
    // We navigate the structure of the tab to insert this message exactly next to the header.
    infoTab.elements[0].children[0].children.splice(4, 0, {
      type : 'html',
      html : warningMessage.outerHTML
    });
  };

  //
  // margin:auto style -> align attribute
  //

  var hasMarginProperty = /\bmargin\b/i;

  var replaceMarginAutoWithAlign = {
    elements: {
      table: function(table) {
        if (!hasMarginProperty.test(table.attributes.style)) {
          return;
        }
        var styles = table.styles || CKEDITOR.tools.parseCssText(table.attributes.style, true);
        splitShorthandProperty(styles, 'margin');
        if (styles['margin-left'] === 'auto') {
          delete styles['margin-left'];
          if (styles['margin-right'] === 'auto') {
            delete styles['margin-right'];
            table.attributes.align = 'center';
          } else {
            table.attributes.align = 'right';
          }
          table.attributes.style = CKEDITOR.tools.writeCssText(styles);
        } else if (styles['margin-right'] === 'auto') {
          delete styles['margin-right'];
          table.attributes.align = 'left';
          table.attributes.style = CKEDITOR.tools.writeCssText(styles);
        }
      }
    }
  };

  var getSubProperties = function(property) {
    return [
      property + '-top',
      property + '-right',
      property + '-bottom',
      property + '-left'
    ];
  };

  var shorthandPropertyMapping = [
    [0, 0, 0, 0],
    [0, 1, 0, 1],
    [0, 1, 2, 1],
    [0, 1, 2, 3]
  ];

  var splitShorthandValue = function(value, properties, styles) {
    var values = value.split(/\s+/);
    shorthandPropertyMapping[values.length - 1].forEach(function(valueIndex, propertyIndex) {
      styles[properties[propertyIndex]] = values[valueIndex];
    });
  };

  // Alternative to CKEDITOR.filter.transformationsTools.splitMarginShorthand() which doesn't behave correctly when the
  // value contains keywords like 'auto'.
  var splitShorthandProperty = function(styles, property) {
    if (styles[property]) {
      splitShorthandValue(styles[property], getSubProperties(property), styles);
      delete styles[property];
    }
  };

  //
  // align attribute -> margin:auto style
  //

  var alignToMargin = {
    left: ['margin-right'],
    right: ['margin-left'],
    center: ['margin-left', 'margin-right']
  };

  var replaceAlignWithMarginAuto = {
    elements: {
      table: function(table) {
        var properties = alignToMargin[table.attributes.align];
        if (properties) {
          delete table.attributes.align;
          var styles = table.styles || CKEDITOR.tools.parseCssText(table.attributes.style || '', true);
          splitShorthandProperty(styles, 'margin');
          properties.forEach(function(property) {
            styles[property] = 'auto';
          });
          joinShorthandProperty(styles, 'margin');
          table.attributes.style = CKEDITOR.tools.writeCssText(styles);
        }
      }
    }
  };

  var joinShorthandValue = function(values) {
    if (values[1] === values[3]) {
      values = values.slice(0, 3);
      if (values[0] === values[2]) {
        values = values.slice(0, 2);
        if (values[0] === values[1]) {
          values = values.slice(0, 1);
        }
      }
    }
    return values;
  };

  var joinShorthandProperty = function(styles, property) {
    var subProperties = getSubProperties(property);
    var values = [];
    for (var i = 0; i < subProperties.length; i++) {
      var value = styles[subProperties[i]];
      if (value) {
        values.push(value);
      } else {
        return;
      }
    }
    styles[property] = joinShorthandValue(values).join(' ');
    subProperties.forEach(function(subProperty) {
      delete styles[subProperty];
    });
  };

  //
  // Merge the rows of a table pasted from outside the editor
  //
  // The helpers are grouped in a namespace in order to keep the number of statements of this module reasonable.
  var pasteTableRows = (function() {
    /**
     * Inserts the rows of the table pasted from outside the editor below the row where the paste happens, instead of
     * inserting a nested table inside the current cell. The pasted cells are aligned with the columns of the edited
     * table based on the position of the caret: the columns that are missing at the beginning, at the end or in the
     * middle of a pasted row are filled with empty cells, and the edited table is extended with empty columns when the
     * pasted rows are wider than the edited table.
     *
     * @param {CKEDITOR.editor} editor the editor where the content is pasted
     * @param {CKEDITOR.eventInfo} event the paste event
     */
    var mergePastedTableRows = function(editor, event) {
      var data = event.data;
      if (!isExternalPaste(editor, data)) {
        return;
      }
      // Let the default paste behavior handle the tables that contain images, in order for the upload plugin to upload
      // the pasted images (the images are marked for upload by a paste listener that runs after this one, and only if
      // the pasted content is inserted by the editor).
      if (/<img[\s>]/i.test(data.dataValue || '')) {
        return;
      }

      var cell = getPasteCell(editor, data);
      var table = getTable(cell);
      var rows = table && getPastedRows(data, editor.document.$);
      // A single row is not worth converting into table rows (this also avoids surprising the user when the pasted text
      // happens to contain a tab).
      if (!rows || rows.length < 2) {
        return;
      }

      // Save the content before the change so that it can be undone.
      editor.fire('saveSnapshot');

      insertRows(table, cell.parentNode, getColumnIndex(cell), rows);

      // Prevent the default insertion of the pasted content, which would create a nested table inside the current cell.
      // The check is done when the pasted content is inserted, at the end of the paste event listeners chain.
      data.dataValue = '';

      // Save the new content and trigger the 'change' event, which is used among others by the realtime collaboration.
      editor.fire('saveSnapshot');

      // Let the plugins that react to pasted content (e.g. to upload the pasted images) process the inserted rows.
      setTimeout(function() {
        editor.fire('afterPaste');
      }, 0);
    };

    /**
     * @param {CKEDITOR.editor} editor the editor where the content is pasted
     * @param {Object} data the data of the paste event
     * @returns {Element} the table cell where the content is pasted, or null if the content is not pasted inside a cell
     */
    var getPasteCell = function(editor, data) {
      var selection = editor.getSelection();
      var range = data.range || (selection && selection.getRanges()[0]);
      // Handle only the paste at a caret position. The paste over a selection of cells is already handled by the table
      // selection plugin (it replaces the content of the selected cells).
      if (!range || !range.collapsed) {
        return null;
      }
      var element = toElement(range.startContainer.$);
      // Look for the closest table cell (the pasted content can be inserted inside a nested element of the cell).
      while (element && !isTableCell(element)) {
        element = element.parentNode;
      }
      return element;
    };

    /**
     * @param {Object} data the data of the paste event
     * @param {CKEDITOR.editor} editor the editor where the content is pasted
     * @returns {Boolean} whether the pasted content comes from outside the editor
     */
    var isExternalPaste = function(editor, data) {
      // A table copied from within the editor is usually meant to be inserted as is (e.g. nested inside a cell).
      return data.method !== 'drop' && data.dataTransfer &&
        data.dataTransfer.getTransferType(editor) === CKEDITOR.DATA_TRANSFER_EXTERNAL;
    };

    /**
     * @param {Element} cell a table cell
     * @returns {HTMLTableElement} the table that contains the given cell
     */
    var getTable = function(cell) {
      return cell && cell.closest ? cell.closest('table') : null;
    };

    /**
     * @param {Object} data the data of the paste event
     * @param {Document} doc the document used to create the elements
     * @returns {Array} the rows of the pasted content, or null if the pasted content is not tabular
     */
    var getPastedRows = function(data, doc) {
      // Fall back on the tab separated values when the HTML representation of the pasted content is missing or has been
      // filtered out, because this is the plain text representation of a spreadsheet selection.
      return parsePastedTable(data.dataValue, doc) ||
        parseTabSeparatedValues(data.dataTransfer.getData('text/plain'), doc);
    };

    var toElement = function(node) {
      return node.nodeType === CKEDITOR.NODE_ELEMENT ? node : node.parentNode;
    };

    var isTableCell = function(element) {
      if (element.nodeType !== CKEDITOR.NODE_ELEMENT) {
        return false;
      }
      var name = element.nodeName.toLowerCase();
      return name === 'td' || name === 'th';
    };

    /**
     * @param {Element} cell a table cell
     * @returns {number} the index of the column where the given cell starts
     */
    var getColumnIndex = function(cell) {
      var index = 0;
      var sibling = cell.previousElementSibling;
      while (sibling) {
        index += sibling.colSpan || 1;
        sibling = sibling.previousElementSibling;
      }
      return index;
    };

    /**
     * @param {String} html the HTML content that is pasted
     * @param {Document} doc the document used to create the elements
     * @returns {Array} the rows of the first table found in the pasted HTML, or null if there's no table
     */
    var parsePastedTable = function(html, doc) {
      if (!html || !/<table[\s>]/i.test(html)) {
        return null;
      }
      var container = doc.createElement('div');
      // The container is not attached to the document, so the styles and the scripts from the pasted HTML are neither
      // applied nor executed.
      container.innerHTML = html;
      var table = container.querySelector('table');
      return table ? toArray(table.rows).map(describePastedRow) : null;
    };

    /**
     * @param {HTMLTableRowElement} row a row of the pasted table
     * @returns {Object} the description of the given row, with the list of cells and their child nodes
     */
    var describePastedRow = function(row) {
      return {
        attributes: toArray(row.attributes).map(function(attribute) {
          return [attribute.name, attribute.value];
        }),
        cells: toArray(row.cells).map(function(cell) {
          return {
            name: cell.nodeName.toLowerCase(),
            colspan: cell.colSpan,
            rowspan: cell.rowSpan,
            // The attributes are copied in order to preserve the styling of the pasted cells (the paste filter has
            // already removed the attributes that could change the document structure or execute code).
            attributes: toArray(cell.attributes).map(function(attribute) {
              return [attribute.name, attribute.value];
            }),
            // The child nodes are moved, not cloned, in order to preserve the pasted widgets (e.g. images, macros).
            children: toArray(cell.childNodes)
          };
        })
      };
    };

    /**
     * @param {String} text the plain text representation of the pasted content
     * @param {Document} doc the document used to create the text nodes
     * @returns {Array} the rows described by the given tab separated values, or null if there aren't at least two rows
     */
    var parseTabSeparatedValues = function(text, doc) {
      if (!text || text.indexOf('\t') < 0) {
        return null;
      }
      var lines = text.replace(/\r\n?/g, '\n').split('\n');
      // Remove the trailing empty lines (spreadsheet applications add one at the end of the copied range).
      while (lines.length && !lines[lines.length - 1].trim()) {
        lines.pop();
      }
      if (lines.length < 2) {
        return null;
      }
      return lines.map(function(line) {
        return {
          attributes: [],
          cells: line.split('\t').map(function(value) {
            return {
              name: 'td',
              colspan: 1,
              rowspan: 1,
              attributes: [],
              children: [doc.createTextNode(value)]
            };
          })
        };
      });
    };

    /**
     * @param {HTMLTableElement} table the table where the rows are inserted
     * @param {HTMLTableRowElement} startRow the row below which the pasted rows are inserted
     * @param {Number} startColumn the column where the first pasted cell is inserted
     * @param {Array} rows the description of the rows to insert
     */
    var insertRows = function(table, startRow, startColumn, rows) {
      var doc = table.ownerDocument;
      var columnCount = getTableColumnCount(table);
      // The edited table is extended with empty columns when the pasted rows are wider than the edited table.
      var neededColumnCount = rows.reduce(function(count, row) {
        return Math.max(count, startColumn + getRowWidth(row.cells));
      }, columnCount);

      if (neededColumnCount > columnCount) {
        toArray(table.rows).forEach(function(row) {
          padRow(row, neededColumnCount);
        });
      }

      var previousRow = startRow;
      rows.forEach(function(row) {
        var newRow = doc.createElement('tr');
        row.attributes.forEach(function(attribute) {
          newRow.setAttribute(attribute[0], attribute[1]);
        });
        // Leave the columns before the caret position empty.
        for (var i = 0; i < startColumn; i++) {
          newRow.appendChild(doc.createElement('td'));
        }
        row.cells.forEach(function(cell) {
          newRow.appendChild(createCell(doc, cell));
        });
        padRow(newRow, neededColumnCount);
        previousRow.parentNode.insertBefore(newRow, previousRow.nextSibling);
        previousRow = newRow;
      });
    };

    /**
     * @param {Document} doc the document used to create the cell
     * @param {Object} cell the description of the pasted cell
     * @returns {Element} the table cell to insert in the edited table
     */
    var createCell = function(doc, cell) {
      var newCell = doc.createElement(cell.name);
      cell.attributes.forEach(function(attribute) {
        newCell.setAttribute(attribute[0], attribute[1]);
      });
      cell.children.forEach(function(child) {
        newCell.appendChild(child);
      });
      return newCell;
    };

    /**
     * @param {HTMLTableElement} table a table
     * @returns {Number} the number of columns of the given table
     */
    var getTableColumnCount = function(table) {
      return toArray(table.rows).reduce(function(count, row) {
        return Math.max(count, getRowWidth(toArray(row.cells)));
      }, 0);
    };

    /**
     * @param {Array} cells a list of table cells
     * @returns {Number} the number of columns covered by the given cells
     */
    var getRowWidth = function(cells) {
      return cells.reduce(function(width, cell) {
        return width + (cell.colSpan || cell.colspan || 1);
      }, 0);
    };

    /**
     * Appends empty cells to the given row until it covers the given number of columns.
     *
     * @param {HTMLTableRowElement} row a table row
     * @param {Number} columnCount the number of columns that the row must cover
     */
    var padRow = function(row, columnCount) {
      var width = getRowWidth(toArray(row.cells));
      for (var i = width; i < columnCount; i++) {
        row.appendChild(row.ownerDocument.createElement('td'));
      }
    };

    var toArray = function(list) {
      return Array.prototype.slice.call(list);
    };

    return {
      addListener: function(editor) {
        // The priority must be:
        // * higher than the priority of the paste listeners that clean the pasted content (1, 3 and 6), so that we
        //   handle the filtered content
        // * lower than the priority of the table selection plugin paste listener (10), which stops the paste event
        //   listeners chain when it handles the paste (e.g. when the caret is at the beginning or at the end of a table
        //   row), in order to handle these cases ourselves
        // * lower than the priority of the listener that inserts the pasted content (1000), which allows us to prevent
        //   the default insertion by resetting the pasted content
        // See https://ckeditor.com/docs/ckeditor4/latest/api/CKEDITOR_event.html#method-on
        editor.on('paste', function(event) {
          mergePastedTableRows(editor, event);
        }, null, null, 7);
      },
      // Exposed for tests.
      insertRows: insertRows,
      parsePastedTable: parsePastedTable,
      parseTabSeparatedValues: parseTabSeparatedValues
    };
  })();

  CKEDITOR.plugins.xwikiTable = {
    replaceMarginAutoWithAlign: replaceMarginAutoWithAlign.elements.table,
    replaceAlignWithMarginAuto: replaceAlignWithMarginAuto.elements.table,
    // Exposed for tests.
    insertRows: pasteTableRows.insertRows,
    parsePastedTable: pasteTableRows.parsePastedTable,
    parseTabSeparatedValues: pasteTableRows.parseTabSeparatedValues
  };
})();
