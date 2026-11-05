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

import java.util.Collections;
import java.util.Locale;

import javax.inject.Provider;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockitoAnnotations;
import org.slf4j.Logger;
import org.xwiki.model.reference.DocumentReference;
import org.xwiki.model.reference.DocumentReferenceResolver;
import org.xwiki.query.Query;
import org.xwiki.query.QueryManager;

import com.xpn.xwiki.XWikiContext;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Unit tests for {@link DefaultShortLinkManager}.
 *
 * @version $Id$
 */
class DefaultShortLinkManagerTest
{
    @Mock
    private Logger logger;

    @Mock
    private QueryManager queryManager;

    @Mock
    private DocumentReferenceResolver<String> documentReferenceResolver;

    @Mock
    private Provider<XWikiContext> contextProvider;

    @Mock
    private ShortLinkCodeGenerator codeGenerator;

    @InjectMocks
    private DefaultShortLinkManager manager;

    @BeforeEach
    void setUp()
    {
        MockitoAnnotations.openMocks(this);
    }

    @Test
    void resolveWithInvalidCodeDoesNotQuery() throws Exception
    {
        assertNull(this.manager.resolve(null));
        assertNull(this.manager.resolve(""));
        assertNull(this.manager.resolve("AbCdEf2"));
        assertNull(this.manager.resolve("AbCdEf20"));
        assertNull(this.manager.resolve("AbCdEf2O"));

        verifyNoInteractions(this.queryManager);
    }

    @Test
    void resolveWithUnknownCodeReturnsNull() throws Exception
    {
        Query query = mock(Query.class);
        when(this.queryManager.createQuery(anyString(), eq(Query.XWQL))).thenReturn(query);
        doReturn(Collections.emptyList()).when(query).execute();

        assertNull(this.manager.resolve("AbCdEf23"));
    }

    @Test
    void resolveReturnsTheDefaultDocumentEvenForATranslationRow() throws Exception
    {
        Query query = mock(Query.class);
        when(this.queryManager.createQuery(anyString(), eq(Query.XWQL))).thenReturn(query);
        Object[] row = { "Space.Page", "fr" };
        doReturn(Collections.singletonList(row)).when(query).execute();
        when(this.documentReferenceResolver.resolve("Space.Page"))
            .thenReturn(new DocumentReference("xwiki", "Space", "Page"));

        DocumentReference reference = this.manager.resolve("AbCdEf23");

        assertEquals(new DocumentReference("xwiki", "Space", "Page"), reference);
    }

    @Test
    void isCodeUsedByOtherDocumentIgnoresTheSameDocument() throws Exception
    {
        Query query = mock(Query.class);
        when(this.queryManager.createQuery(anyString(), eq(Query.XWQL))).thenReturn(query);
        Object[] row = { "Space.Page", "" };
        doReturn(Collections.singletonList(row)).when(query).execute();
        when(this.documentReferenceResolver.resolve("Space.Page"))
            .thenReturn(new DocumentReference("xwiki", "Space", "Page"));

        assertEquals(false,
            this.manager.isCodeUsedByOtherDocument("AbCdEf23", new DocumentReference("xwiki", "Space", "Page")));
        assertEquals(true,
            this.manager.isCodeUsedByOtherDocument("AbCdEf23", new DocumentReference("xwiki", "Other", "Page")));
    }

    @Test
    void isCodeUsedByOtherDocumentIgnoresTheLocaleOfTheSameDocument() throws Exception
    {
        Query query = mock(Query.class);
        when(this.queryManager.createQuery(anyString(), eq(Query.XWQL))).thenReturn(query);
        Object[] row = { "Space.Page", "fr" };
        doReturn(Collections.singletonList(row)).when(query).execute();
        when(this.documentReferenceResolver.resolve("Space.Page"))
            .thenReturn(new DocumentReference("xwiki", "Space", "Page"));

        // The reference coming from the stored document uses Locale.ROOT while the resolved one has no locale.
        assertEquals(false, this.manager.isCodeUsedByOtherDocument("AbCdEf23",
            new DocumentReference("xwiki", "Space", "Page", Locale.ROOT)));
        // The same translation must also be recognized as the same document.
        assertEquals(false, this.manager.isCodeUsedByOtherDocument("AbCdEf23",
            new DocumentReference("xwiki", "Space", "Page", Locale.FRENCH)));
    }

    @Test
    void isCodeUsedByOtherDocumentReturnsFalseForInvalidCode() throws Exception
    {
        assertEquals(false,
            this.manager.isCodeUsedByOtherDocument("bad", new DocumentReference("xwiki", "Space", "Page")));

        verifyNoInteractions(this.queryManager);
    }
}
