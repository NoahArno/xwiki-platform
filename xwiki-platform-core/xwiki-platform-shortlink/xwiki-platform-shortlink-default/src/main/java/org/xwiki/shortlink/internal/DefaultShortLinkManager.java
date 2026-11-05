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
package org.xwiki.shortlink.internal;

import java.util.Date;
import java.util.List;
import java.util.Locale;

import javax.inject.Inject;
import javax.inject.Provider;
import javax.inject.Singleton;

import org.apache.commons.lang3.StringUtils;
import org.slf4j.Logger;
import org.xwiki.component.annotation.Component;
import org.xwiki.model.reference.DocumentReference;
import org.xwiki.model.reference.DocumentReferenceResolver;
import org.xwiki.query.Query;
import org.xwiki.query.QueryException;
import org.xwiki.query.QueryManager;
import org.xwiki.shortlink.ShortLinkException;
import org.xwiki.shortlink.ShortLinkManager;

import com.xpn.xwiki.XWikiContext;
import com.xpn.xwiki.XWikiException;
import com.xpn.xwiki.doc.XWikiDocument;
import com.xpn.xwiki.objects.BaseObject;

/**
 * Default {@link ShortLinkManager} implementation, backed by an XObject stored on the page.
 *
 * @version $Id$
 * @since 18.1.0
 */
@Component(roles = ShortLinkManager.class)
@Singleton
public class DefaultShortLinkManager implements ShortLinkManager
{
    private static final String QUERY_STATEMENT =
        "select doc.fullName, doc.language from Document doc, doc.object(XWiki.ShortLinkCodeClass) obj "
            + "where obj.code = :code";

    private static final int MAX_CODE_ATTEMPTS = 5;

    private static final String ALLOCATION_COMMENT = "分配短链编号";

    @Inject
    private Logger logger;

    @Inject
    private QueryManager queryManager;

    @Inject
    private DocumentReferenceResolver<String> documentReferenceResolver;

    @Inject
    private Provider<XWikiContext> contextProvider;

    @Inject
    private ShortLinkCodeGenerator codeGenerator;

    @Override
    public String getCode(DocumentReference documentReference) throws ShortLinkException
    {
        return readCode(getDocument(documentReference));
    }

    @Override
    public String getOrCreateCode(DocumentReference documentReference) throws ShortLinkException
    {
        return getOrCreateCode(getDocument(documentReference));
    }

    @Override
    public String getOrCreateCode(XWikiDocument document) throws ShortLinkException
    {
        String code = readCode(document);
        if (code != null) {
            return code;
        }

        code = createUniqueCode();
        XWikiContext context = getContext();
        try {
            BaseObject object = document.getXObject(ShortLinkCodeClassInitializer.REFERENCE, true, context);
            object.setStringValue(ShortLinkCodeClassInitializer.PROPERTY_CODE, code);
            object.setDateValue(ShortLinkCodeClassInitializer.PROPERTY_CREATED, new Date());
            context.getWiki().saveDocument(document, ALLOCATION_COMMENT, true, context);
        } catch (XWikiException e) {
            throw new ShortLinkException(
                String.format("为页面 [%s] 保存短链编号失败", document.getDocumentReference()), e);
        }
        return code;
    }

    @Override
    public DocumentReference resolve(String code) throws ShortLinkException
    {
        if (!ShortLinkCodeGenerator.isValid(code)) {
            return null;
        }
        List<Object[]> rows = findRows(code);
        if (rows.isEmpty()) {
            return null;
        }
        if (rows.size() > 1) {
            this.logger.warn("短链编号 [{}] 命中了 [{}] 个页面，使用第一个", code, rows.size());
        }
        return toDocumentReference(rows.get(0));
    }

    @Override
    public boolean isCodeUsedByOtherDocument(String code, DocumentReference documentReference) throws ShortLinkException
    {
        if (!ShortLinkCodeGenerator.isValid(code)) {
            return false;
        }
        DocumentReference normalizedReference = withoutLocale(documentReference);
        for (Object[] row : findRows(code)) {
            if (!withoutLocale(toDocumentReference(row)).equals(normalizedReference)) {
                return true;
            }
        }
        return false;
    }

    @Override
    public String createUniqueCode() throws ShortLinkException
    {
        for (int i = 0; i < MAX_CODE_ATTEMPTS; i++) {
            String code = this.codeGenerator.generate();
            if (resolve(code) == null) {
                return code;
            }
        }
        throw new ShortLinkException(
            String.format("连续 %s 次生成的短链编号都已被占用", MAX_CODE_ATTEMPTS));
    }

    private String readCode(XWikiDocument document)
    {
        BaseObject object = document.getXObject(ShortLinkCodeClassInitializer.REFERENCE);
        if (object == null) {
            return null;
        }
        String code = object.getStringValue(ShortLinkCodeClassInitializer.PROPERTY_CODE);
        String trimmedCode = StringUtils.trimToNull(code);
        return ShortLinkCodeGenerator.isValid(trimmedCode) ? trimmedCode : null;
    }

    @SuppressWarnings("unchecked")
    private List<Object[]> findRows(String code) throws ShortLinkException
    {
        try {
            Query query = this.queryManager.createQuery(QUERY_STATEMENT, Query.XWQL);
            query.bindValue("code", code);
            return query.execute();
        } catch (QueryException e) {
            throw new ShortLinkException(String.format("按短链编号 [%s] 查询页面失败", code), e);
        }
    }

    private DocumentReference toDocumentReference(Object[] row)
    {
        // XObjects are stored per document reference, ignoring the locale, so a code is shared by all the
        // translations of a page. We therefore always resolve to the default (locale-less) document: the wiki will
        // then display the translation matching the reader's language.
        String fullName = (String) row[0];
        return this.documentReferenceResolver.resolve(fullName);
    }

    private DocumentReference withoutLocale(DocumentReference reference)
    {
        // Always rebuild the reference without a locale: a document loaded from the store and a reference resolved
        // from a full name don't use the same representation for the default locale (null vs Locale.ROOT), and
        // comparing them directly would make a document look like "another document" and trigger a new code on every
        // save.
        return new DocumentReference(reference, (Locale) null);
    }

    private XWikiDocument getDocument(DocumentReference documentReference) throws ShortLinkException
    {
        XWikiContext context = getContext();
        try {
            return context.getWiki().getDocument(documentReference, context);
        } catch (XWikiException e) {
            throw new ShortLinkException(String.format("读取页面 [%s] 失败", documentReference), e);
        }
    }

    private XWikiContext getContext()
    {
        XWikiContext context = this.contextProvider.get();
        if (context == null) {
            throw new IllegalStateException("XWiki context 不可用");
        }
        return context;
    }
}
